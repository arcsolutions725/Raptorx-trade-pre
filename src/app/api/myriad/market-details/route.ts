import { NextRequest, NextResponse } from "next/server";
import { myriadFetchText } from "@/lib/myriad/serverFetch";
import { mapMyriadMarketDetailToMarketDetails } from "@/lib/myriad/mapMyriadMarketDetails";

/**
 * GET /api/myriad/market-details?slug=<slug or numeric id>[&network=<id>]
 * Proxies Myriad GET /markets/{slug}. Myriad doesn't find every market by slug: some (e.g. BNB Chain AMM markets
 * whose slug ends in a random suffix, like `…-20-billion-2d759207-922`) answer 404 by slug but load by id with
 * their network (`/markets/23912?network_id=56`; with a slug, `network_id` gives 400 "Invalid market id"). So a
 * slug that 404s is looked up by keyword, matched exactly, and fetched by id + network; a numeric segment is an id.
 */

type ListRow = { id?: number; slug?: string; networkId?: number };

const DEFAULT_NETWORK = Number(process.env.MYRIAD_MARKETS_NETWORK_ID) || 56;

async function fetchMarket(pathId: string, q: URLSearchParams) {
  const res = await myriadFetchText(`/markets/${encodeURIComponent(pathId)}`, q);
  return { res, text: await res.text() };
}

/** Distinctive words of a slug to search with (the random suffix and short words left out). */
function keywordsFor(slug: string): string[] {
  const words = slug
    .split("-")
    .filter((w) => w.length >= 4 && !/^[0-9a-f]*\d[0-9a-f]*$/i.test(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 3);
}

/** The id and network of the market with exactly this slug, via the list's keyword search. */
async function findBySlug(slug: string): Promise<{ id: number; networkId: number } | null> {
  for (const keyword of keywordsFor(slug)) {
    const res = await myriadFetchText("/markets", new URLSearchParams({ keyword, trading_model: "all", limit: "50" }));
    if (!res.ok) continue;
    const body = (await res.json().catch(() => null)) as { data?: ListRow[] } | null;
    const hit = body?.data?.find((m) => m.slug === slug && m.id != null);
    if (hit?.id != null) return { id: hit.id, networkId: hit.networkId ?? DEFAULT_NETWORK };
  }
  return null;
}

export async function GET(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("slug")?.trim();
  if (!slug) {
    return NextResponse.json({ error: "Missing slug" }, { status: 400 });
  }
  const network = Number(request.nextUrl.searchParams.get("network")) || DEFAULT_NETWORK;

  try {
    let found: { res: Response; text: string };
    if (/^\d+$/.test(slug)) {
      found = await fetchMarket(slug, new URLSearchParams({ network_id: String(network), trading_model: "all" }));
    } else {
      found = await fetchMarket(slug, new URLSearchParams({ trading_model: "all" }));
      if (found.res.status === 404) {
        const hit = await findBySlug(slug);
        if (hit) {
          found = await fetchMarket(String(hit.id), new URLSearchParams({ network_id: String(hit.networkId), trading_model: "all" }));
        }
      }
    }

    const { res, text } = found;
    if (!res.ok) {
      let detail = text.slice(0, 500);
      try {
        const j = JSON.parse(text);
        detail = j.detail || j.message || j.error || detail;
      } catch {
        /* */
      }
      return NextResponse.json(
        { error: `Myriad API error (${res.status}): ${detail}` },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }
    const raw = JSON.parse(text);
    const body = mapMyriadMarketDetailToMarketDetails(raw);
    return NextResponse.json(body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `Myriad market-details failed: ${msg}` },
      { status: 502 }
    );
  }
}
