import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/polymarket/historical-data?clob_token_id=<outcome token>&interval=1h|6h|1d|1w|1m|all
 * A Polymarket outcome's price history for the chart, as { s, t, o, h, l, c, v } (one price per point, so
 * o = h = l = c).
 *
 * Source: Data API v2 GET /v2/prices-history (docs: api-reference/markets/get-a-tokens-price-history). The CLOB's
 * /prices-history was retired in December 2026 (410 "CLOB price history has been retired"), which emptied every
 * Polymarket chart. Points come oldest first as { timestamp, price, resolution_seconds }; the last one is the latest
 * tick, and a resolved market ends on its payout.
 */

const DATA_API = "https://data-api.polymarket.com/v2/prices-history";
const MAX_POINTS = 400;
const MAX_PAGES = 4;

type PricePoint = { timestamp?: number; price?: number | string };
type Page = { data?: PricePoint[] | null; pagination?: { has_more?: boolean; next_cursor?: string | null } };

class UpstreamError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** One window of the series, following the cursor when the first page is full. */
async function fetchSeries(tokenId: string, window: Record<string, string>): Promise<PricePoint[]> {
  const points: PricePoint[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const qs = new URLSearchParams(cursor ? { token_id: tokenId, cursor } : { token_id: tokenId, ...window });
    const res = await fetch(`${DATA_API}?${qs.toString()}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new UpstreamError(res.status, `prices-history ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as Page;
    points.push(...(json.data ?? []));
    cursor = json.pagination?.has_more ? (json.pagination.next_cursor ?? null) : null;
    if (!cursor) break;
  }
  return points;
}

/**
 * "All": the whole life in 3-hour steps (kept forever). A market younger than about two weeks gets too few of those,
 * so it steps down to the last month in 30-minute steps, then the last week in 5-minute steps.
 */
async function fetchAll(tokenId: string): Promise<PricePoint[]> {
  const MIN_POINTS = 120;
  let points = await fetchSeries(tokenId, { interval: "max", bucket_seconds: "10800" });
  if (points.length >= MIN_POINTS) return points;
  const month = await fetchSeries(tokenId, { interval: "1m" });
  if (month.length > points.length) points = month;
  if (points.length >= MIN_POINTS) return points;
  const week = await fetchSeries(tokenId, { interval: "1w" });
  return week.length > points.length ? week : points;
}

const INTERVALS = new Set(["1h", "6h", "1d", "1w", "1m"]);

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  // clob_token_id is the outcome token; the other two names are kept for old callers that sent it under them
  const tokenId = (
    searchParams.get("clob_token_id") ||
    searchParams.get("condition_id") ||
    searchParams.get("market_id") ||
    ""
  ).trim();
  if (!/^\d{1,100}$/.test(tokenId)) {
    return NextResponse.json({ error: "clob_token_id (the outcome token id) is required" }, { status: 400 });
  }
  const interval = (searchParams.get("interval") || "all").toLowerCase();
  const from = Number(searchParams.get("from")) || null;
  const to = Number(searchParams.get("to")) || null;

  try {
    const raw = INTERVALS.has(interval) ? await fetchSeries(tokenId, { interval }) : await fetchAll(tokenId);

    const seen = new Set<number>();
    const series = raw
      .map((p) => ({ time: Number(p.timestamp), price: typeof p.price === "string" ? parseFloat(p.price) : Number(p.price) }))
      .filter((p) => Number.isFinite(p.time) && p.time > 0 && Number.isFinite(p.price))
      .filter((p) => (!from || p.time >= from) && (!to || p.time <= to))
      .sort((a, b) => a.time - b.time)
      .filter((p) => (seen.has(p.time) ? false : (seen.add(p.time), true)));

    // the chart reads ~400 points smoothly; keep the first and the latest
    let points = series;
    if (series.length > MAX_POINTS) {
      const step = (series.length - 1) / (MAX_POINTS - 1);
      const keep = new Set<number>([0, series.length - 1]);
      for (let i = 1; i < MAX_POINTS - 1; i++) keep.add(Math.round(i * step));
      points = series.filter((_, i) => keep.has(i));
    }

    const t = points.map((p) => p.time);
    const c = points.map((p) => p.price);
    return NextResponse.json(
      { s: "ok", t, o: c, h: c, l: c, c, v: points.map(() => 0) },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" } },
    );
  } catch (err) {
    console.error("Polymarket price history:", err instanceof Error ? err.message : err);
    const busy = err instanceof UpstreamError && (err.status === 429 || err.status === 503);
    return NextResponse.json(
      { error: busy ? "Polymarket is busy. The chart will load in a moment." : "Couldn't load this chart from Polymarket." },
      { status: 502 },
    );
  }
}
