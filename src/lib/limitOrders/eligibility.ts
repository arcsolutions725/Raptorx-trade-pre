/**
 * Whether a Base token can take a price or circulating-cap limit order.
 * Display market cap may still fall back to FDV; cap orders never do.
 */
import { getAddress } from "viem";
import {
  BASE_CHAIN_ID,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  findPayToken,
  type Address,
} from "@/lib/contracts/trading";
import { readTokenMeta } from "@/lib/trading/chain";
import { isBlockedToken } from "@/lib/trading/risk";
import { impliedPrice, type LimitMode, type LimitQuoteSymbol } from "./math";

export type { LimitQuoteSymbol };

export interface LimitMarketSnapshot {
  chainId: number;
  tokenAddress: string;
  tokenSymbol: string | null;
  tokenDecimals: number | null;
  priceUsd: number | null;
  priceQuote: number | null;
  quoteUsd: number | null;
  circulatingMarketCap: number | null;
  fdv: number | null;
  circulatingSupply: number | null;
  liquidityUsd: number | null;
  valuation: "circulating" | "fdv" | "missing";
  source: string;
  observedAt: string;
  pairAddress: string | null;
}

export interface LimitEligibility {
  priceOrders: boolean;
  capOrders: boolean;
  reasons: string[];
  recovery: string | null;
  snapshot: LimitMarketSnapshot;
}

const MIN_LIQUIDITY_USD = 10_000;
const QUOTE: Record<LimitQuoteSymbol, Address> = {
  USDC: USDC_BASE_ADDRESS,
  WETH: WETH_BASE_ADDRESS,
};

export function quoteAddress(symbol: LimitQuoteSymbol): Address {
  return QUOTE[symbol];
}

export async function loadLimitSnapshot(
  tokenAddress: string,
  quote: LimitQuoteSymbol,
): Promise<LimitMarketSnapshot> {
  const observedAt = new Date().toISOString();
  const empty: LimitMarketSnapshot = {
    chainId: BASE_CHAIN_ID,
    tokenAddress: tokenAddress.toLowerCase(),
    tokenSymbol: null,
    tokenDecimals: null,
    priceUsd: null,
    priceQuote: null,
    quoteUsd: null,
    circulatingMarketCap: null,
    fdv: null,
    circulatingSupply: null,
    liquidityUsd: null,
    valuation: "missing",
    source: "dexscreener",
    observedAt,
    pairAddress: null,
  };
  if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) return empty;

  const address = getAddress(tokenAddress);
  const [meta, pools, quoteUsd] = await Promise.all([
    readTokenMeta(address).catch(() => null),
    fetchBasePools(address),
    quoteUsdPrice(quote),
  ]);

  const best = deepestBasePool(address, pools);
  const priceUsd = num(best?.priceUsd);
  const circulatingMarketCap = num(best?.marketCap);
  const fdv = num(best?.fdv);
  const liquidityUsd = num(best?.liquidity?.usd);
  const circulatingSupply =
    circulatingMarketCap && priceUsd ? circulatingMarketCap / priceUsd : null;
  const priceQuote = priceUsd && quoteUsd ? priceUsd / quoteUsd : null;

  return {
    ...empty,
    tokenAddress: address.toLowerCase(),
    tokenSymbol: meta?.symbol ?? (typeof best?.baseToken?.symbol === "string" ? best.baseToken.symbol : null),
    tokenDecimals: meta?.decimals ?? null,
    priceUsd,
    priceQuote,
    quoteUsd,
    circulatingMarketCap,
    fdv,
    circulatingSupply,
    liquidityUsd,
    valuation: circulatingMarketCap ? "circulating" : fdv ? "fdv" : "missing",
    pairAddress: typeof best?.pairAddress === "string" ? best.pairAddress : null,
  };
}

export function assessLimitEligibility(
  snapshot: LimitMarketSnapshot,
  mode: LimitMode,
): LimitEligibility {
  const reasons: string[] = [];
  if (snapshot.chainId !== BASE_CHAIN_ID) reasons.push("This token is not on Base.");
  if (snapshot.tokenDecimals == null) reasons.push("The contract is not a readable Base token.");
  if (findPayToken(snapshot.tokenAddress)) reasons.push("ETH, WETH and USDC are quote assets, not limit-order tokens.");
  if (isBlockedToken(snapshot.tokenAddress)) reasons.push("Trading this token is blocked.");
  if (snapshot.priceUsd == null || snapshot.priceQuote == null) reasons.push("No reliable token price is available.");
  if (snapshot.liquidityUsd == null || snapshot.liquidityUsd < MIN_LIQUIDITY_USD) {
    reasons.push("The deepest pool is too thin for a limit order.");
  }

  const priceOrders = reasons.length === 0;
  const capReasons = [...reasons];
  if (snapshot.valuation !== "circulating" || snapshot.circulatingSupply == null || snapshot.circulatingMarketCap == null) {
    capReasons.push("Circulating supply is missing. Cap orders stay off. FDV is not used.");
  }
  const capOrders = capReasons.length === 0;
  const activeReasons = mode === "cap" ? capReasons : reasons;
  return {
    priceOrders,
    capOrders,
    reasons: activeReasons,
    recovery: activeReasons.length
      ? mode === "cap" && priceOrders
        ? "Use a price order, or wait until circulating supply is available."
        : "Try again when the token has a live Base pool and a reliable price."
      : null,
    snapshot,
  };
}

export function reviewGuard(snapshot: LimitMarketSnapshot, targetCap: number): string | null {
  if (snapshot.circulatingSupply == null || snapshot.quoteUsd == null) return null;
  return impliedPrice(targetCap, snapshot.circulatingSupply, snapshot.quoteUsd);
}

async function fetchBasePools(address: string): Promise<unknown[]> {
  try {
    const res = await fetch(`https://api.dexscreener.com/token-pairs/v1/base/${address}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json) ? json : [];
  } catch {
    return [];
  }
}

function deepestBasePool(address: string, pools: unknown[]): any {
  const a = address.toLowerCase();
  let best: any = null;
  let bestLiq = -1;
  for (const pool of pools as any[]) {
    if (String(pool?.baseToken?.address ?? "").toLowerCase() !== a) continue;
    const liq = num(pool?.liquidity?.usd) ?? 0;
    if (liq > bestLiq) {
      best = pool;
      bestLiq = liq;
    }
  }
  return best;
}

async function quoteUsdPrice(quote: LimitQuoteSymbol): Promise<number | null> {
  if (quote === "USDC") return 1;
  const pools = await fetchBasePools(WETH_BASE_ADDRESS);
  const best = deepestBasePool(WETH_BASE_ADDRESS, pools);
  return num(best?.priceUsd);
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
