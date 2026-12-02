/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * GET /api/token-candles?address=0x… — a Base token's daily candles since it started trading (Birdeye, through
 * Uniblock), for the token page's 1D / 3D / 7D / 1M / ALL. The page's free source only goes back 180 days; when
 * this has nothing (no key, an error, an unknown token) the page uses that instead.
 */
import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";

export const dynamic = "force-dynamic";

const BIRDEYE_OHLCV = "https://api.uniblock.dev/direct/v1/Birdeye/defi/ohlcv";
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const DAY = 86_400;
/** Birdeye answers with at most 1,000 candles. */
const MAX_DAYS = 1000;

type Row = { t: number; o: number; h: number; l: number; c: number; v: number };

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

/** Throws when there is no answer, so a failure is never cached. */
async function fetchDaily(address: string): Promise<Row[]> {
  const apiKey = process.env.UNIBLOCK_API_KEY;
  if (!apiKey) throw new Error("no key");
  const now = Math.floor(Date.now() / 1000);
  const url = new URL(BIRDEYE_OHLCV);
  url.searchParams.set("address", address);
  url.searchParams.set("type", "1D");
  url.searchParams.set("currency", "usd");
  url.searchParams.set("time_from", String(now - (MAX_DAYS - 1) * DAY));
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

const fetchDailyCached = unstable_cache(fetchDaily, ["token-daily-candles-v1"], {
  revalidate: 600,
  tags: ["token-candles"],
});

export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!ADDRESS_RE.test(address)) {
    return NextResponse.json({ error: "Invalid address" }, { status: 400 });
  }
  try {
    const candles = await fetchDailyCached(address.toLowerCase());
    return NextResponse.json(
      { candles },
      { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
    );
  } catch {
    // the page falls back to its free source
    return NextResponse.json(
      { candles: [] },
      { headers: { "Cache-Control": "public, s-maxage=60" } },
    );
  }
}
