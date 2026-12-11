import { NextRequest, NextResponse } from "next/server";
import { isKalshiTicker, kalshiEventUrl, kalshiSeriesUrl, parseKalshiSeriesSlug } from "@/lib/kalshi/links";

/**
 * GET /api/kalshi/web-url?series=<series ticker>&event=<event ticker>
 * -> { url, exact }: the kalshi.com page of that event (exact: true), or the series page when kalshi.com
 * didn't tell us its slug (exact: false). Public data, cached by the CDN per series + event.
 * See lib/kalshi/links.ts for why the slug comes from a redirect.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const series = searchParams.get("series")?.trim() ?? "";
  const event = searchParams.get("event")?.trim() ?? "";
  if (!isKalshiTicker(series) || !isKalshiTicker(event)) {
    return NextResponse.json({ error: "series and event tickers are required" }, { status: 400 });
  }

  let slug: string | null = null;
  try {
    const res = await fetch(kalshiSeriesUrl(series), {
      redirect: "manual",
      headers: { Accept: "text/html" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    slug = parseKalshiSeriesSlug(res.headers.get("location"), series);
    await res.body?.cancel().catch(() => {});
    if (!slug) console.warn(`[kalshi] no slug for ${series}: kalshi.com answered ${res.status}`);
  } catch (err) {
    console.warn(`[kalshi] slug lookup for ${series} failed:`, err instanceof Error ? err.message : err);
  }

  return NextResponse.json(
    slug ? { url: kalshiEventUrl(series, slug, event), exact: true } : { url: kalshiSeriesUrl(series), exact: false },
    {
      headers: {
        // a series keeps its slug; a miss (rate limit, timeout) is retried after a few minutes
        "Cache-Control": slug
          ? "public, s-maxage=86400, stale-while-revalidate=604800"
          : "public, s-maxage=300",
      },
    },
  );
}
