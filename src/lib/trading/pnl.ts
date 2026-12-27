/**
 * PnL from the user's confirmed RaptorX trades: replayed with the average-cost
 * engine (src/lib/pnl/averageCost.ts), valued at current prices, and capped at
 * what the user's wallets still hold on-chain.
 */
import { describeError } from "@/lib/http/apiError";
import type { Trade as TradeRow } from "@prisma/client";
import { getAddress } from "viem";
import type { Address, PnlSummary, Position, PositionDetail, TokenInfo } from "@/lib/contracts/trading";
import { prisma } from "@/lib/prisma";
import {
  replayTrades,
  summarizePositions,
  valuePosition,
  type PositionState,
  type PositionValuation,
} from "@/lib/pnl/averageCost";
import { fallbackPrice } from "@/lib/pnl/history";
import type { PnlTrade } from "@/lib/pnl/averageCost";
import { presentPosition, presentTotals } from "@/lib/pnl/present";
import { readBalances } from "./chain";
import { getMarkets, type MarketData } from "./market";
import { presentTrades } from "./trades";

/** Plenty for one user; keeps a single request bounded. */
export const MAX_TRADES = 5_000;

export interface ComputedPosition {
  token: TokenInfo;
  trades: PnlTrade[];
  state: PositionState;
  valuation: PositionValuation;
  priceUsd: number | null;
  /** True when priceUsd is a stand-in for a market price that couldn't be read. */
  priceIsStale: boolean;
  position: Position;
}

/** Trade rows of one token -> what the PnL engine replays. */
export function toPnlTrades(rows: readonly TradeRow[]): PnlTrade[] {
  return rows.map((t) => ({
    side: t.side === "BUY" ? ("buy" as const) : ("sell" as const),
    tokenAmountRaw: BigInt(t.tokenAmountRaw),
    valueUsd: t.valueUsd ?? 0,
    at: t.confirmedAt ?? t.createdAt,
  }));
}

/** One token's position from its trades (oldest first). `held` undefined = balance unknown. */
export function computePosition(
  rows: readonly TradeRow[],
  market: MarketData | undefined,
  held: bigint | undefined,
): ComputedPosition {
  const first = rows[0];
  const token: TokenInfo = {
    address: getAddress(first.tokenAddress),
    symbol: first.tokenSymbol,
    name: first.tokenName,
    decimals: first.tokenDecimals,
    logoUrl: market?.logoUrl ?? null,
  };
  const trades = toPnlTrades(rows);
  const state = replayTrades(trades);
  let priceUsd = market?.priceUsd ?? null;
  let priceIsStale = false;
  if (priceUsd == null) {
    const lastRow = [...rows].reverse().find((r) => (r.priceUsd ?? 0) > 0);
    priceUsd = fallbackPrice(
      market?.answered ?? false,
      lastRow ? { price: lastRow.priceUsd!, at: lastRow.confirmedAt ?? lastRow.createdAt } : null,
      new Date(),
    );
    priceIsStale = priceUsd !== 0;
  }
  const valuation = valuePosition(state, { decimals: token.decimals, priceUsd, onChainBalanceRaw: held });
  return {
    token,
    trades,
    state,
    valuation,
    priceUsd,
    priceIsStale,
    position: presentPosition(token, state, valuation, priceUsd),
  };
}

/** On-chain balance per token, summed over the wallets that traded it; undefined if unreadable. */
async function heldOnChain(trades: readonly TradeRow[]): Promise<Map<string, bigint | undefined>> {
  const byWallet = new Map<string, Set<string>>();
  for (const t of trades) {
    const set = byWallet.get(t.walletAddress) ?? new Set<string>();
    set.add(t.tokenAddress);
    byWallet.set(t.walletAddress, set);
  }
  const out = new Map<string, bigint | undefined>();
  await Promise.all(
    Array.from(byWallet, async ([wallet, tokens]) => {
      try {
        const b = await readBalances(wallet as Address, Array.from(tokens) as Address[]);
        for (const tk of tokens) {
          const v = b.tokens.get(tk);
          if (out.has(tk) && out.get(tk) === undefined) continue; // already unknown
          out.set(tk, v === undefined ? undefined : (out.get(tk) ?? BigInt(0)) + v);
        }
      } catch (err) {
        console.warn("[pnl] balance read failed:", describeError(err));
        for (const tk of tokens) out.set(tk, undefined);
      }
    }),
  );
  return out;
}

export async function computePositions(
  userId: string,
  onlyToken?: string,
): Promise<{
  positions: ComputedPosition[];
  tradesByToken: Map<string, TradeRow[]>;
  markets: Map<string, MarketData>;
  held: Map<string, bigint | undefined>;
}> {
  const trades = await prisma.trade.findMany({
    where: { userId, status: "CONFIRMED", ...(onlyToken ? { tokenAddress: onlyToken.toLowerCase() } : {}) },
    orderBy: { createdAt: "asc" },
    take: MAX_TRADES,
  });
  const tradesByToken = new Map<string, TradeRow[]>();
  for (const t of trades) {
    const list = tradesByToken.get(t.tokenAddress) ?? [];
    list.push(t);
    tradesByToken.set(t.tokenAddress, list);
  }
  if (!tradesByToken.size) return { positions: [], tradesByToken, markets: new Map(), held: new Map() };

  const tokens = Array.from(tradesByToken.keys());
  const [markets, held] = await Promise.all([getMarkets(tokens), heldOnChain(trades)]);

  const positions = tokens.map((address) =>
    computePosition(tradesByToken.get(address)!, markets.get(address), held.get(address)),
  );
  return { positions, tradesByToken, markets, held };
}

/** Confirmed rows of one token, grouped into rounds the same way as the PnL engine. */
function splitConfirmedRows(rows: readonly TradeRow[]): TradeRow[][] {
  const ordered = [...rows].sort((a, b) => {
    const at = (a.confirmedAt ?? a.createdAt).getTime() - (b.confirmedAt ?? b.createdAt).getTime();
    return at !== 0 ? at : a.id.localeCompare(b.id);
  });
  const cycles: TradeRow[][] = [];
  let current: TradeRow[] = [];
  let holding = BigInt(0);
  for (const row of ordered) {
    const amount = BigInt(row.tokenAmountRaw || "0");
    if (amount <= BigInt(0)) continue;
    if (holding === BigInt(0) && current.length > 0 && row.side === "BUY") {
      cycles.push(current);
      current = [];
    }
    current.push(row);
    if (row.side === "BUY") holding += amount;
    else holding -= amount < holding ? amount : holding;
  }
  if (current.length) cycles.push(current);
  return cycles;
}

const byDisplayOrder = (a: Position, b: Position) => {
  if (a.status !== b.status) return a.status === "open" ? -1 : 1;
  const av = a.status === "open" ? (a.currentValueUsd ?? a.costBasisUsd) : a.investedUsd;
  const bv = b.status === "open" ? (b.currentValueUsd ?? b.costBasisUsd) : b.investedUsd;
  return bv - av;
};

export async function pnlSummary(userId: string, status: "open" | "closed" | "all"): Promise<PnlSummary> {
  const { positions } = await computePositions(userId);
  const totals = presentTotals(summarizePositions(positions));
  return {
    totals,
    positions: positions
      .map((p) => p.position)
      .filter((p) => status === "all" || p.status === status)
      .sort(byDisplayOrder),
    updatedAt: new Date().toISOString(),
  };
}

/** One position with its trades (newest first), or null when the user never traded it. */
export async function positionDetail(userId: string, token: string): Promise<PositionDetail | null> {
  const key = token.toLowerCase();
  const { tradesByToken, markets, held } = await computePositions(userId, token);
  const confirmed = tradesByToken.get(key);
  if (!confirmed?.length) return null;
  const cycles = splitConfirmedRows(confirmed);
  if (!cycles.length) return null;
  const currentRows = cycles[cycles.length - 1];
  if (!currentRows) return null;
  const market = markets.get(key);
  const current = computePosition(currentRows, market, held.get(key));
  const pastPositions = cycles
    .slice(0, -1)
    .reverse()
    .map((cycle) => computePosition(cycle, market, undefined).position);
  const rows = await prisma.trade.findMany({
    where: { userId, tokenAddress: key },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });
  return { position: current.position, pastPositions, trades: await presentTrades(rows) };
}
