"use client";

import { useQuery } from "@tanstack/react-query";
import { isKalshiTicker, kalshiSeriesUrl } from "@/lib/kalshi/links";

/**
 * The kalshi.com page of an event: the series page right away, then the exact event page once
 * /api/kalshi/web-url has Kalshi's slug for the series (lib/kalshi/links.ts). null without tickers.
 */
export function useKalshiWebUrl(seriesTicker?: string | null, eventTicker?: string | null): string | null {
  const series = isKalshiTicker(seriesTicker) ? seriesTicker : null;
  const event = isKalshiTicker(eventTicker) ? eventTicker : null;
  const { data } = useQuery({
    queryKey: ["kalshi-web-url", series, event],
    queryFn: async (): Promise<string | null> => {
      const res = await fetch(
        `/api/kalshi/web-url?series=${encodeURIComponent(series!)}&event=${encodeURIComponent(event!)}`,
      );
      if (!res.ok) throw new Error(`kalshi web url: ${res.status}`);
      const body = (await res.json()) as { url?: unknown };
      return typeof body.url === "string" && body.url.startsWith("https://kalshi.com/") ? body.url : null;
    },
    enabled: !!series && !!event,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 1,
  });
  if (!series || !event) return null;
  return data ?? kalshiSeriesUrl(series);
}
