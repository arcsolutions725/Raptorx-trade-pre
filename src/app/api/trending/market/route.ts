import { NextRequest, NextResponse } from "next/server";
import { applyDexMarketOverlay } from "@/lib/dexscreenerMarketData";

export const dynamic = "force-dynamic";

type OverlayItem = Record<string, unknown> & { tokenAddress?: string; chainId?: string };

/**
 * Patch mcap / price / pair onto screener rows that already rendered from the
 * fast Birdeye list. The first call stays off the chain (pool-by-pool reads are what
 * held the first paint for ~10s). The refreshes after it send `live: true`: the page's
 * pools are then read on chain in one request, because DexScreener itself only publishes
 * new prices every ~35 s and the list moves with them.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      items?: unknown[];
      live?: boolean;
    };
    const livePool = body.live === true ? ("batch" as const) : false;
    const items = Array.isArray(body.items)
      ? (body.items.filter((x) => x && typeof x === "object") as OverlayItem[])
      : [];
    if (!items.length) {
      const res = NextResponse.json({ ok: true, items: [] });
      res.headers.set("Cache-Control", "no-store");
      return res;
    }

    const overlaid = await applyDexMarketOverlay(items, "base", {
      livePool,
      dexOnly: true,
    });

    const res = NextResponse.json({ ok: true, items: overlaid });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Server error";
    console.error("trending/market POST:", e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
