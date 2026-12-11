import { useQuery } from "@tanstack/react-query";

export type PolymarketMarketRef = { conditionId: string; title: string; eventSlug: string };

const cache = new Map<string, PolymarketMarketRef>();

/** Titles and event slugs by condition id (/api/polymarket/market-lookup, Gamma), cached for the page's life. */
export async function lookupPolymarketMarkets(conditionIds: string[]): Promise<Map<string, PolymarketMarketRef>> {
  const out = new Map<string, PolymarketMarketRef>();
  const missing: string[] = [];
  for (const id of conditionIds) {
    const hit = cache.get(id.toLowerCase());
    if (hit) out.set(id, hit);
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const res = await fetch(`/api/polymarket/market-lookup?ids=${chunk.join(",")}`).catch(() => null);
    const json = res?.ok ? ((await res.json().catch(() => null)) as { markets?: PolymarketMarketRef[] } | null) : null;
    for (const m of json?.markets ?? []) {
      cache.set(m.conditionId.toLowerCase(), m);
      const asked = chunk.find((id) => id.toLowerCase() === m.conditionId.toLowerCase());
      if (asked) out.set(asked, m);
    }
  }
  return out;
}

/** conditionId → market title, for lists that only carry the condition id (open orders). */
export function useMarketTitles(conditionIds: string[]) {
  const ids = [...new Set(conditionIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["polymarket-market-titles", ids.join(",")],
    queryFn: async (): Promise<Map<string, string>> => {
      const refs = await lookupPolymarketMarkets(ids);
      const titles = new Map<string, string>();
      refs.forEach((m, id) => {
        if (m.title) titles.set(id, m.title);
      });
      return titles;
    },
    enabled: ids.length > 0,
    staleTime: 300_000,
  });
}
