/**
 * Whether a Base token can take a price or circulating-cap limit order.
 * Display market cap may still fall back to FDV; cap orders never do.
 */
import { erc20Abi, getAddress } from "viem";
import {
  BASE_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  findPayToken,
  type Address,
} from "@/lib/contracts/trading";
import { baseClient, readTokenMeta } from "@/lib/trading/chain";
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
  blockNumber: string | null;
  blockTimestamp: number | null;
  secondPriceUsd: number | null;
  supplyDefinition: string;
  sourceAgeMs: number;
  poolCount: number;
  totalSupply: string | null;
  supplyStable: boolean;
}

export interface LimitEligibility {
  priceOrders: boolean;
  capOrders: boolean;
  reasons: string[];
  recovery: string | null;
  snapshot: LimitMarketSnapshot;
}

const MIN_LIQUIDITY_USD = 10_000;
const MIN_SINGLE_POOL_LIQUIDITY_USD = 50_000;
const MAX_PRICE_DIVERGENCE = 0.08;
export const MAX_SNAPSHOT_AGE_MS = 90_000;
export const MAX_BLOCK_AGE_MS = 60_000;
const QUOTE: Record<LimitQuoteSymbol, Address> = {
  USDC: USDC_BASE_ADDRESS,
  WETH: WETH_BASE_ADDRESS,
  ETH: NATIVE_ETH_ADDRESS,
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
    blockNumber: null,
    blockTimestamp: null,
    secondPriceUsd: null,
    supplyDefinition: "circulating",
    sourceAgeMs: 0,
    poolCount: 0,
    totalSupply: null,
    supplyStable: true,
  };
  if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) return empty;

  const address = getAddress(tokenAddress);
  const [meta, pools, quoteUsd, block, supplyA, supplyB] = await Promise.all([
    readTokenMeta(address).catch(() => null),
    fetchBasePools(address),
    quoteUsdPrice(quote),
    baseClient()
      .getBlock()
      .catch(() => null),
    readTotalSupply(address),
    readTotalSupply(address),
  ]);
  const blockNumber = block?.number != null ? block.number.toString() : null;
  const blockTimestamp = block?.timestamp != null ? Number(block.timestamp) : null;
  const supplyStable = supplyA != null && supplyB != null && supplyA === supplyB;

  const ranked = rankedBasePools(address, pools);
  const best = ranked[0] ?? null;
  const second = ranked[1] ?? null;
  const priceUsd = num(best?.priceUsd);
  const secondPriceUsd = num(second?.priceUsd);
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
    blockNumber,
    blockTimestamp,
    secondPriceUsd,
    sourceAgeMs: Math.max(0, Date.now() - Date.parse(observedAt)),
    poolCount: ranked.length,
    totalSupply: supplyA,
    supplyStable,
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
  if (snapshot.priceUsd == null || snapshot.priceQuote == null || snapshot.quoteUsd == null) {
    reasons.push("No reliable token price is available.");
  }
  if (snapshot.liquidityUsd == null || snapshot.liquidityUsd < MIN_LIQUIDITY_USD) {
    reasons.push("The deepest pool is too thin for a limit order.");
  }
  if (snapshot.poolCount <= 1 && (snapshot.liquidityUsd == null || snapshot.liquidityUsd < MIN_SINGLE_POOL_LIQUIDITY_USD)) {
    reasons.push("Only one pool is available and it is too thin to trust a single trade.");
  }
  if (pricesDiverge(snapshot.priceUsd, snapshot.secondPriceUsd)) {
    reasons.push("Independent pool prices disagree. Limit orders stay paused until they agree.");
  }
  if (!snapshot.blockNumber) reasons.push("The latest Base block could not be read.");
  if (snapshot.sourceAgeMs > MAX_SNAPSHOT_AGE_MS) reasons.push("The price snapshot is stale.");
  if (snapshot.blockTimestamp != null && Date.now() / 1000 - snapshot.blockTimestamp > MAX_BLOCK_AGE_MS / 1000) {
    reasons.push("The latest Base block is stale.");
  }
  if (!snapshot.supplyStable) reasons.push("Token supply changed during the check. Limit orders stay paused.");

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

export function liveCapUsd(snapshot: LimitMarketSnapshot): number | null {
  if (snapshot.priceUsd == null || snapshot.quoteUsd == null || snapshot.circulatingSupply == null) return null;
  const cap = snapshot.priceUsd * snapshot.circulatingSupply;
  return Number.isFinite(cap) && cap > 0 ? cap : snapshot.circulatingMarketCap;
}

function pricesDiverge(a: number | null, b: number | null): boolean {
  if (a == null || b == null || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) > MAX_PRICE_DIVERGENCE;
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

function rankedBasePools(address: string, pools: unknown[]): any[] {
  const a = address.toLowerCase();
  return (pools as any[])
    .filter((pool) => String(pool?.baseToken?.address ?? "").toLowerCase() === a)
    .sort((left, right) => (num(right?.liquidity?.usd) ?? 0) - (num(left?.liquidity?.usd) ?? 0));
}

async function readTotalSupply(address: Address): Promise<string | null> {
  try {
    const value = await baseClient().readContract({ address, abi: erc20Abi, functionName: "totalSupply" });
    return value.toString();
  } catch {
    return null;
  }
}

async function quoteUsdPrice(quote: LimitQuoteSymbol): Promise<number | null> {
  const address = quote === "USDC" ? USDC_BASE_ADDRESS : WETH_BASE_ADDRESS;
  const pools = await fetchBasePools(address);
  const best = rankedBasePools(address, pools)[0];
  return num(best?.priceUsd);
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
