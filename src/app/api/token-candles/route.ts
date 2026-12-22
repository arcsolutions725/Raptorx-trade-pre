/**
 * GET /api/token-candles?address=0x…[&type=1m|3m|5m|15m|30m|1H|4H|8H|1D][&pool=0x…] — a Base token's candles
 * (Birdeye through Uniblock, else the pool's from GeckoTerminal), cached on the server and the CDN.
 * - 1D (the default): daily candles since it started trading, for the token page's 1D / 3D / 7D / 1M / ALL
 *   (the page's free source only goes back 180 days).
 * - The minute and hour sizes: the chart's fallback when its free source (GeckoTerminal, called from the
 *   visitor's browser at ~30 calls a minute) refuses, so a timeframe never sits on "busy" (owner 2026-12-02:
 *   "all charts must be shown to the trader quickly").
 * When this has nothing (no key, an error, an unknown token) it answers an empty list and the page uses its
 * free source.
 */
import { NextRequest, NextResponse } from "next/server";
import { CANDLE_TYPES, getTokenCandles, isCandleType } from "@/lib/tokenCandles";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!ADDRESS_RE.test(address)) {
    return NextResponse.json({ error: "Invalid address" }, { status: 400 });
  }
  const rawType = (req.nextUrl.searchParams.get("type") ?? "1D").trim();
  if (!isCandleType(rawType)) {
    return NextResponse.json({ error: "Invalid type" }, { status: 400 });
  }
  const { ttl } = CANDLE_TYPES[rawType];
  const pool = (req.nextUrl.searchParams.get("pool") ?? "").trim();
  const candles = await getTokenCandles(address, rawType, pool);
  if (candles.length) {
    return NextResponse.json(
      { candles },
      { headers: { "Cache-Control": `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}` } },
    );
  }
  // the page shows the candles it already has and asks again
  return NextResponse.json(
    { candles: [] },
    { headers: { "Cache-Control": `public, s-maxage=${Math.min(60, ttl)}` } },
  );
}
