/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * GET /api/token-candles?address=0x…[&type=1m|3m|5m|15m|30m|1H|4H|8H|1D] — a Base token's candles (Birdeye,
 * through Uniblock), cached on the server and the CDN.
 * - 1D (the default): daily candles since it started trading, for the token page's 1D / 3D / 7D / 1M / ALL
 *   (the page's free source only goes back 180 days).
 * - The minute and hour sizes: the chart's fallback when its free source (GeckoTerminal, called from the
 *   visitor's browser at ~30 calls a minute) refuses, so a timeframe never sits on "busy" (owner 2026-12-02:
 *   "all charts must be shown to the trader quickly").
 * When this has nothing (no key, an error, an unknown token) it answers an empty list and the page uses its
 * free source.
 */
import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";

export const dynamic = "force-dynamic";

const BIRDEYE_OHLCV = "https://api.uniblock.dev/direct/v1/Birdeye/defi/ohlcv";
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
/** Birdeye answers with at most 1,000 candles. */
const MAX_CANDLES = 1000;

/** Candle size (s) and how long an answer is reused (s), per Birdeye type. */
const TYPES = {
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
type CandleType = keyof typeof TYPES;
const isType = (v: string): v is CandleType => Object.prototype.hasOwnProperty.call(TYPES, v);

type Row = { t: number; o: number; h: number; l: number; c: number; v: number };

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

/** Throws when there is no answer, so a failure is never cached. */
async function fetchCandles(address: string, type: CandleType): Promise<Row[]> {
  const apiKey = process.env.UNIBLOCK_API_KEY;
  if (!apiKey) throw new Error("no key");
  const { step } = TYPES[type];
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
  const rows: Row[] = [];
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

/** One cache per size, each kept as long as its candles stay current. */
const cached = new Map<CandleType, (address: string) => Promise<Row[]>>();
function cachedFetch(type: CandleType) {
  let fn = cached.get(type);
  if (!fn) {
    // the daily key stays the one it always had, so its cache carries over
    const key = type === "1D" ? "token-daily-candles-v1" : `token-candles-v2-${type}`;
    fn = unstable_cache((address: string) => fetchCandles(address, type), [key], {
      revalidate: TYPES[type].ttl,
      tags: ["token-candles"],
    });
    cached.set(type, fn);
  }
  return fn;
}

export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!ADDRESS_RE.test(address)) {
    return NextResponse.json({ error: "Invalid address" }, { status: 400 });
  }
  const rawType = (req.nextUrl.searchParams.get("type") ?? "1D").trim();
  if (!isType(rawType)) {
    return NextResponse.json({ error: "Invalid type" }, { status: 400 });
  }
  const { ttl } = TYPES[rawType];
  try {
    const candles = await cachedFetch(rawType)(address.toLowerCase());
    return NextResponse.json(
      { candles },
      { headers: { "Cache-Control": `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}` } },
    );
  } catch {
    // the page falls back to its free source
    return NextResponse.json(
      { candles: [] },
      { headers: { "Cache-Control": `public, s-maxage=${Math.min(60, ttl)}` } },
    );
  }
}
