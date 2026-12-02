/**
 * Token details and USD market data for trading on Base.
 *
 * - Decimals, symbol and name come from the token contract (decimals must
 *   never come from a third party: they decide every amount).
 * - Price, liquidity, logo and pair age come from DexScreener, cached briefly.
 *   They are for display, PnL and risk warnings only, never for amounts a
 *   transaction depends on (those come from 0x and the chain).
 */
import { describeError } from "@/lib/http/apiError";
import { getAddress } from "viem";
import {
  USDC_BASE_ADDRESS,
  findPayToken,
  type Address,
  type TokenInfo,
} from "@/lib/contracts/trading";
import { readTokenMeta } from "./chain";
import { WETH_BASE } from "./config";
import { zeroExEthPriceUsd } from "./zeroex";

const DEXSCREENER = "https://api.dexscreener.com";
const MARKET_TTL_MS = 15_000;
const FETCH_TIMEOUT_MS = 3_000;
/**
 * DexScreener's batch endpoint (tokens/v1) answers with one pool per token, and not always the
 * deepest: a busy token can come back with a small side pool (the new AERO came back with a $4k
 * pool while its main pools hold millions). A token whose pool there holds less than this is looked
 * up again with all its pools (token-pairs/v1), so risk warnings, listing and prices don't rest on
 * a side pool.
 */
const FULL_LOOKUP_BELOW_USD = 100_000;
/** At most this many full lookups (one request each) per call, so a wallet of small tokens can't fan out. */
const FULL_LOOKUP_MAX = 8;

export interface MarketData {
  priceUsd: number | null;
  /**
   * Sum of the USD liquidity of the pools where this is the base token: all of them when the batch
   * answer looked thin (under FULL_LOOKUP_BELOW_USD), else at least the batch pool's.
   */
  liquidityUsd: number | null;
  logoUrl: string | null;
  /** When the oldest pool was created, if known. */
  pairCreatedAt: Date | null;
  /** 24h price change of the deepest pool, percent. */
  change24hPct: number | null;
  /** The deepest pool, for price history. */
  pairAddress: string | null;
  /** True when DexScreener answered (so no price means no market, not an outage). */
  answered: boolean;
}

const EMPTY: MarketData = {
  priceUsd: null,
  liquidityUsd: null,
  logoUrl: null,
  pairCreatedAt: null,
  change24hPct: null,
  pairAddress: null,
  answered: false,
};
const NO_MARKET: MarketData = { ...EMPTY, answered: true };

const marketCache = new Map<string, { at: number; data: MarketData }>();
/** Token metadata never changes; "not a token" answers are rechecked after a while. */
const metaCache = new Map<string, { at: number; info: TokenInfo | null }>();
const NOT_TOKEN_TTL_MS = 5 * 60_000;

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** A percent change above -100 (a price can't fall by more). */
const pct = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > -100 && n < 1e6 ? n : null;
};

const POOL_RE = /^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

/** Only https image URLs from known image hosts are passed on to browsers. */
const LOGO_HOSTS = new Set(["dd.dexscreener.com", "cdn.dexscreener.com", "coin-images.coingecko.com", "assets.coingecko.com"]);
export function safeLogoUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && LOGO_HOSTS.has(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * One token's market from DexScreener pools: liquidity summed over the pools where it is the base
 * token (a pool where it is the quote prices the other token), price, logo and 24h change from the
 * deepest of them, age from the oldest. NO_MARKET when none has it as the base token.
 */
export function marketFromPools(address: string, pools: readonly unknown[]): MarketData {
  const a = address.toLowerCase();
  let best: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  let bestLiq = -1;
  let liq = 0;
  let created: number | null = null;
  let found = false;
  for (const p of pools as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (String(p?.baseToken?.address ?? "").toLowerCase() !== a) continue;
    found = true;
    const l = num(p?.liquidity?.usd) ?? 0;
    const c = num(p?.pairCreatedAt);
    liq += l;
    if (c != null) created = created == null ? c : Math.min(created, c);
    if (l > bestLiq) {
      best = p;
      bestLiq = l;
    }
  }
  if (!found) return NO_MARKET;
  return {
    priceUsd: num(best?.priceUsd),
    liquidityUsd: liq > 0 ? liq : null,
    logoUrl: safeLogoUrl(best?.info?.imageUrl),
    pairCreatedAt: created != null ? new Date(created) : null,
    change24hPct: pct(best?.priceChange?.h24),
    pairAddress: POOL_RE.test(String(best?.pairAddress ?? "")) ? String(best.pairAddress) : null,
    answered: true,
  };
}

async function getJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: ctrl.signal });
    if (!res.ok) throw new Error(`dexscreener ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Up to 30 tokens in one request (tokens/v1): one pool each. */
async function fetchMarkets(addresses: string[]): Promise<void> {
  const now = Date.now();
  try {
    const json = await getJson(`${DEXSCREENER}/tokens/v1/base/${addresses.join(",")}`);
    const pools = Array.isArray(json) ? json : [];
    for (const a of addresses) marketCache.set(a, { at: now, data: marketFromPools(a, pools) });
  } catch (err) {
    console.warn("[trading] market data unavailable:", describeError(err));
    // Cache the miss briefly so an outage doesn't make every request wait.
    for (const a of addresses) if (!marketCache.has(a)) marketCache.set(a, { at: now, data: EMPTY });
  }
}

/** All of one token's pools (token-pairs/v1). Keeps the batch answer if this fails or finds less. */
async function fetchAllPools(address: string): Promise<void> {
  try {
    const json = await getJson(`${DEXSCREENER}/token-pairs/v1/base/${address}`);
    if (!Array.isArray(json)) return;
    const full = marketFromPools(address, json);
    const prev = marketCache.get(address)?.data;
    if ((full.liquidityUsd ?? 0) >= (prev?.liquidityUsd ?? 0)) marketCache.set(address, { at: Date.now(), data: full });
  } catch (err) {
    console.warn("[trading] pool lookup unavailable:", describeError(err));
  }
}

/** Has a market, but the one pool the batch gave holds little: worth a look at all its pools. */
function looksThin(address: string): boolean {
  const d = marketCache.get(address)?.data;
  return !!d && d.liquidityUsd != null && d.liquidityUsd < FULL_LOOKUP_BELOW_USD;
}

/** Market data for tokens, keyed by lowercase address. ETH maps to WETH's market. */
export async function getMarkets(addresses: readonly string[]): Promise<Map<string, MarketData>> {
  const lookup = (a: string) => (findPayToken(a)?.symbol === "ETH" ? WETH_BASE : a).toLowerCase();
  const uniq = Array.from(new Set(addresses.map(lookup)));
  const now = Date.now();
  const stale = uniq.filter((a) => {
    const hit = marketCache.get(a);
    return !hit || now - hit.at > MARKET_TTL_MS;
  });
  for (let i = 0; i < stale.length; i += 30) await fetchMarkets(stale.slice(i, i + 30));
  // in the callers' order (traded tokens come first), so the cap keeps the ones that matter
  await Promise.all(stale.filter(looksThin).slice(0, FULL_LOOKUP_MAX).map(fetchAllPools));
  if (marketCache.size > 5_000) {
    for (const [k, v] of marketCache) if (now - v.at > MARKET_TTL_MS * 20) marketCache.delete(k);
  }
  const out = new Map<string, MarketData>();
  for (const a of addresses) out.set(a.toLowerCase(), marketCache.get(lookup(a))?.data ?? EMPTY);
  return out;
}

/**
 * USD price of a pay token. USDC counts as exactly $1 so that USDC trades
 * keep exact USD values; ETH and WETH use the WETH market price, or 0x's ETH
 * price when the market data is down.
 */
export async function payTokenPriceUsd(address: string): Promise<number | null> {
  if (address.toLowerCase() === USDC_BASE_ADDRESS.toLowerCase()) return 1;
  const m = await getMarkets([address]);
  const price = m.get(address.toLowerCase())?.priceUsd ?? null;
  const symbol = findPayToken(address)?.symbol;
  if (price != null || (symbol !== "ETH" && symbol !== "WETH")) return price;
  return zeroExEthPriceUsd();
}

/**
 * Token details (contract metadata + logo). null when the address is not an
 * ERC-20 on Base. Metadata is cached for the life of the server instance.
 */
export async function getTokenInfo(address: Address): Promise<TokenInfo | null> {
  const pay = findPayToken(address);
  if (pay) return pay;
  const key = address.toLowerCase();
  let hit = metaCache.get(key);
  if (!hit || (hit.info === null && Date.now() - hit.at > NOT_TOKEN_TTL_MS)) {
    const meta = await readTokenMeta(key as Address); // throws if the RPC is down
    if (metaCache.size > 5_000) metaCache.clear();
    hit = {
      at: Date.now(),
      info: meta
        ? { address: getAddress(key), symbol: meta.symbol, name: meta.name, decimals: meta.decimals, logoUrl: null }
        : null,
    };
    metaCache.set(key, hit);
  }
  const info = hit.info;
  if (!info) return null;
  const market = (await getMarkets([key])).get(key);
  return { ...info, logoUrl: market?.logoUrl ?? null };
}
