import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/polymarket/market-lookup?ids=<conditionId>,<conditionId>…  (up to 50)
 * -> { markets: [{ conditionId, title, eventSlug }] }
 *
 * Titles and the event page for markets My orders only knows by condition id (open orders). The old code
 * asked the CLOB client's getMarket, which went with @polymarket/clob-client; Gamma answers the same by
 * `condition_ids`.
 */
const ID = /^0x[0-9a-fA-F]{64}$/;

export async function GET(request: NextRequest) {
  const ids = [
    ...new Set(
      (request.nextUrl.searchParams.get("ids") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => ID.test(s)),
    ),
  ].slice(0, 50);
  if (ids.length === 0) return NextResponse.json({ markets: [] });

  try {
    const qs = ids.map((id) => `condition_ids=${id}`).join("&");
    const res = await fetch(`https://gamma-api.polymarket.com/markets?${qs}&limit=${ids.length}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`gamma ${res.status}`);
    const rows = (await res.json()) as Array<{
      conditionId?: string;
      question?: string;
      groupItemTitle?: string;
      slug?: string;
      events?: Array<{ slug?: string; title?: string }>;
    }>;
    const markets = (Array.isArray(rows) ? rows : [])
      .filter((m) => typeof m.conditionId === "string")
      .map((m) => ({
        conditionId: m.conditionId as string,
        title: m.question || m.groupItemTitle || m.events?.[0]?.title || "",
        eventSlug: m.events?.[0]?.slug || m.slug || "",
      }));
    return NextResponse.json(
      { markets },
      { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
    );
  } catch (error) {
    console.error("Polymarket market lookup error:", error);
    return NextResponse.json({ markets: [] }, { status: 502 });
  }
}
