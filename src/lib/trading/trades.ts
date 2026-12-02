/** Trade rows -> the API's Trade shape, and the trade history page. */
import type { Trade as TradeRow } from "@prisma/client";
import { getAddress } from "viem";
import { explorerTxUrl, findPayToken, type Hex, type Trade, type TradesPage } from "@/lib/contracts/trading";
import { prisma } from "@/lib/prisma";
import { roundPrice, roundUsd, tokenAmount } from "@/lib/pnl/present";
import { getMarkets } from "./market";

export function presentTrade(t: TradeRow, logoUrl: string | null): Trade {
  const pay = findPayToken(t.payTokenAddress);
  return {
    id: t.id,
    status: t.status.toLowerCase() as Trade["status"],
    side: t.side === "BUY" ? "buy" : "sell",
    token: {
      address: getAddress(t.tokenAddress),
      symbol: t.tokenSymbol,
      name: t.tokenName,
      decimals: t.tokenDecimals,
      logoUrl,
    },
    tokenAmount: tokenAmount(BigInt(t.tokenAmountRaw), t.tokenDecimals),
    payToken: pay ?? {
      address: getAddress(t.payTokenAddress),
      symbol: t.payTokenSymbol,
      name: t.payTokenSymbol,
      decimals: t.payTokenDecimals,
      logoUrl: null,
    },
    payAmount: tokenAmount(BigInt(t.payAmountRaw), t.payTokenDecimals),
    priceUsd: t.priceUsd == null ? null : roundPrice(t.priceUsd),
    valueUsd: t.valueUsd == null ? null : roundUsd(t.valueUsd),
    feeUsd: t.feeUsd == null ? null : roundUsd(t.feeUsd),
    slippageBps: t.slippageBps,
    pointsAwarded: t.pointsAwarded,
    txHash: t.txHash as Hex,
    explorerUrl: explorerTxUrl(t.txHash),
    createdAt: t.createdAt.toISOString(),
    confirmedAt: t.confirmedAt?.toISOString() ?? null,
  };
}

/** Presents rows with their token logos (one batched market lookup). */
export async function presentTrades(rows: readonly TradeRow[]): Promise<Trade[]> {
  const markets = rows.length ? await getMarkets(rows.map((r) => r.tokenAddress)) : new Map();
  return rows.map((r) => presentTrade(r, markets.get(r.tokenAddress)?.logoUrl ?? null));
}

/** Cursor = the id of the last trade on the previous page (opaque to clients). */
const CURSOR_RE = /^[a-z0-9]{20,40}$/;

export async function listTrades(
  userId: string,
  opts: { token?: string; cursor?: string; limit: number },
): Promise<TradesPage | null> {
  if (opts.cursor && !CURSOR_RE.test(opts.cursor)) return null;
  const rows = await prisma.trade.findMany({
    where: { userId, ...(opts.token ? { tokenAddress: opts.token.toLowerCase() } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, opts.limit);
  return {
    trades: await presentTrades(page),
    nextCursor: rows.length > opts.limit ? page[page.length - 1].id : null,
  };
}
