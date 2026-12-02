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

const DEXSCREENER = "https://api.dexscreener.com/tokens/v1/base";
const MARKET_TTL_MS = 15_000;
const FETCH_TIMEOUT_MS = 3_000;

export interface MarketData {
  priceUsd: number | null;
  /** Sum of the USD liquidity of the pools where this is the base token. */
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

async function fetchMarkets(addresses: string[]): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const now = Date.now();
  try {
    const res = await fetch(`${DEXSCREENER}/${addresses.join(",")}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`dexscreener ${res.status}`);
    const json: unknown = await res.json();
    const pairs: any[] = Array.isArray(json) ? json : []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const wanted = new Set(addresses);
    const acc = new Map<string, { best: any; bestLiq: number; liq: number; created: number | null }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const p of pairs) {
      const baseAddr = String(p?.baseToken?.address ?? "").toLowerCase();
      if (!wanted.has(baseAddr)) continue;
      const liq = num(p?.liquidity?.usd) ?? 0;
      const created = num(p?.pairCreatedAt);
      const cur = acc.get(baseAddr) ?? { best: null, bestLiq: -1, liq: 0, created: null };
      cur.liq += liq;
      if (created != null) cur.created = cur.created == null ? created : Math.min(cur.created, created);
      if (liq > cur.bestLiq) {
        cur.best = p;
        cur.bestLiq = liq;
      }
      acc.set(baseAddr, cur);
    }
    for (const a of addresses) {
      const hit = acc.get(a);
      marketCache.set(a, {
        at: now,
        data: hit
          ? {
              priceUsd: num(hit.best?.priceUsd),
              liquidityUsd: hit.liq > 0 ? hit.liq : null,
              logoUrl: safeLogoUrl(hit.best?.info?.imageUrl),
              pairCreatedAt: hit.created != null ? new Date(hit.created) : null,
              change24hPct: pct(hit.best?.priceChange?.h24),
              pairAddress: POOL_RE.test(String(hit.best?.pairAddress ?? "")) ? String(hit.best.pairAddress) : null,
              answered: true,
            }
          : NO_MARKET,
      });
    }
  } catch (err) {
    console.warn("[trading] market data unavailable:", describeError(err));
    // Cache the miss briefly so an outage doesn't make every request wait.
    for (const a of addresses) if (!marketCache.has(a)) marketCache.set(a, { at: now, data: EMPTY });
  } finally {
    clearTimeout(timer);
  }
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
