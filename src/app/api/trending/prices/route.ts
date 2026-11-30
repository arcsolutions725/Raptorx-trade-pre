import { after, NextRequest, NextResponse } from "next/server";
import { getLivePrices, snapsSettled } from "@/lib/dexscreenerMarketData";

export const dynamic = "force-dynamic";

/** One page of the list, with room to spare. */
const MAX_ADDRESSES = 60;
const ADDRESS = /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

/**
 * Live prices of a page of tokens: `?chain=base&a=0x…,0x…`. The RexScreener list asks every few seconds (its
 * rows change places with their price). A GET with the addresses sorted, so everyone looking at the same page
 * shares one URL and the CDN answers most of them: the chain is read about once every two seconds per page,
 * however many people watch.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const chain = String(q.get("chain") || "").toLowerCase();
  const addresses = [...new Set((q.get("a") || "").split(",").map((s) => s.trim()))]
    .filter((s) => ADDRESS.test(s))
    .slice(0, MAX_ADDRESSES);
  try {
    const items = await getLivePrices(chain, addresses);
    after(snapsSettled);
    return NextResponse.json(
      { ok: true, items },
      {
        headers: {
          "Cache-Control": items.length
            ? "public, max-age=0, s-maxage=2, stale-while-revalidate=2"
            : "no-store",
        },
      },
    );
  } catch (e: unknown) {
    console.error("trending/prices GET:", e);
    return NextResponse.json(
      { ok: false, items: [] },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
