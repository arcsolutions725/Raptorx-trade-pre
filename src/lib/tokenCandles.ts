/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * A Base token's candles, read by the server and cached: Birdeye (through Uniblock) first, else the pool's
 * from GeckoTerminal. Used by /api/token-candles (the chart) and the Technical Report.
 */
import { unstable_cache } from "next/cache";
import { mergeCandles } from "@/lib/chartFrames";

const BIRDEYE_OHLCV = "https://api.uniblock.dev/direct/v1/Birdeye/defi/ohlcv";
/** Birdeye answers with at most 1,000 candles. */
const MAX_CANDLES = 1000;

/** Candle size (s) and how long an answer is reused (s), per Birdeye type. */
export const CANDLE_TYPES = {
  "1m": { step: 60, ttl: 20 },
  "3m": { step: 180, ttl: 30 },
  "5m": { step: 300, ttl: 30 },
  "15m": { step: 900, ttl: 60 },
  "30m": { step: 1800, ttl: 60 },
  "1H": { step: 3600, ttl: 120 },
  "4H": { step: 14_400, ttl: 300 },
  "8H": { step: 28_800, ttl: 300 },
  "1D": { step: 86_400, ttl: 600 },
} as const;
export type CandleType = keyof typeof CANDLE_TYPES;
export const isCandleType = (v: string): v is CandleType => Object.prototype.hasOwnProperty.call(CANDLE_TYPES, v);

export type CandleRow = { t: number; o: number; h: number; l: number; c: number; v: number };

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

/** Throws when there is no answer, so a failure is never cached. */
async function fetchCandles(address: string, type: CandleType): Promise<CandleRow[]> {
  const apiKey = process.env.UNIBLOCK_API_KEY;
  if (!apiKey) throw new Error("no key");
  const { step } = CANDLE_TYPES[type];
  const now = Math.floor(Date.now() / 1000);
  const url = new URL(BIRDEYE_OHLCV);
  url.searchParams.set("address", address);
  url.searchParams.set("type", type);
  url.searchParams.set("currency", "usd");
  url.searchParams.set("time_from", String(now - (MAX_CANDLES - 1) * step));
  url.searchParams.set("time_to", String(now));
  const res = await fetch(url.toString(), {
    headers: { accept: "application/json", "x-api-key": apiKey, "x-chain": "base" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ohlcv ${res.status}`);
  const json: any = await res.json();
  const items: any[] = json?.data?.items ?? json?.data?.data?.items ?? json?.items ?? [];
  const rows: CandleRow[] = [];
  for (const x of Array.isArray(items) ? items : []) {
    const t = num(x?.unixTime ?? x?.unix_time);
    const [o, h, l, c] = [num(x?.o), num(x?.h), num(x?.l), num(x?.c)];
    if (!(t > 0) || ![o, h, l, c].every((n) => n > 0)) continue;
    const usd = num(x?.v_usd ?? x?.vUsd);
    const v = num(x?.v);
    rows.push({ t, o, h, l, c, v: Number.isFinite(usd) ? usd : Number.isFinite(v) ? v * c : 0 });
  }
  if (rows.length < 2) throw new Error("no candles");
  return rows.sort((a, b) => a.t - b.t);
}

export const POOL_RE = /^0x([a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/;
/** GeckoTerminal's size for each type, and the size to put its candles together into. */
const GT_TYPES: Record<CandleType, { unit: "minute" | "hour" | "day"; aggregate: number }> = {
  "1m": { unit: "minute", aggregate: 1 },
  "3m": { unit: "minute", aggregate: 1 },
  "5m": { unit: "minute", aggregate: 5 },
  "15m": { unit: "minute", aggregate: 15 },
  "30m": { unit: "minute", aggregate: 15 },
  "1H": { unit: "hour", aggregate: 1 },
  "4H": { unit: "hour", aggregate: 4 },
  "8H": { unit: "hour", aggregate: 4 },
  "1D": { unit: "day", aggregate: 1 },
};

/**
 * The pool's candles from GeckoTerminal, read by the server: when Birdeye has none (2026-12-22: ANTS, with
 * the visitor's own GeckoTerminal calls refused, showed DexScreener's chart instead of ours). Cached and
 * shared by every visitor, so it costs GeckoTerminal one call per pool and size per refresh.
 */
async function fetchGtCandles(pool: string, address: string, type: CandleType): Promise<CandleRow[]> {
  const { unit, aggregate } = GT_TYPES[type];
  const res = await fetch(
    `https://api.geckoterminal.com/api/v2/networks/base/pools/${pool}/ohlcv/${unit}?aggregate=${aggregate}&limit=1000&currency=usd&token=${address}`,
    { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) },
  );
  if (!res.ok) throw new Error(`gt ohlcv ${res.status}`);
  const json: any = await res.json();
  const list: unknown[] = json?.data?.attributes?.ohlcv_list ?? [];
  const rows: CandleRow[] = [];
  for (const x of list) {
    if (!Array.isArray(x)) continue;
    const [t, o, h, l, c, v] = x.map(num);
    if (!(t > 0) || ![o, h, l, c].every((n) => n > 0)) continue;
    rows.push({ t, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }
  const sorted = mergeCandles(rows.sort((a, b) => a.t - b.t), CANDLE_TYPES[type].step);
  if (sorted.length < 2) throw new Error("no candles");
  return sorted;
}

const cachedGt = new Map<CandleType, (pool: string, address: string) => Promise<CandleRow[]>>();
function cachedGtFetch(type: CandleType) {
  let fn = cachedGt.get(type);
  if (!fn) {
    fn = unstable_cache((pool: string, address: string) => fetchGtCandles(pool, address, type), [`gt-pool-candles-v1-${type}`], {
      revalidate: CANDLE_TYPES[type].ttl,
      tags: ["token-candles"],
    });
    cachedGt.set(type, fn);
  }
  return fn;
}

/** One cache per size, each kept as long as its candles stay current. */
const cached = new Map<CandleType, (address: string) => Promise<CandleRow[]>>();
function cachedFetch(type: CandleType) {
  let fn = cached.get(type);
  if (!fn) {
    // the daily key stays the one it always had, so its cache carries over
    const key = type === "1D" ? "token-daily-candles-v1" : `token-candles-v2-${type}`;
    fn = unstable_cache((address: string) => fetchCandles(address, type), [key], {
      revalidate: CANDLE_TYPES[type].ttl,
      tags: ["token-candles"],
    });
    cached.set(type, fn);
  }
  return fn;
}

/** The token's candles, oldest first; empty when neither source has any. */
export async function getTokenCandles(address: string, type: CandleType, pool?: string | null): Promise<CandleRow[]> {
  try {
    return await cachedFetch(type)(address.toLowerCase());
  } catch {
    /* Birdeye has none: the pool's from GeckoTerminal */
  }
  if (pool && POOL_RE.test(pool)) {
    try {
      return await cachedGtFetch(type)(pool.toLowerCase(), address.toLowerCase());
    } catch {
      /* nothing from either source */
    }
  }
  return [];
}
