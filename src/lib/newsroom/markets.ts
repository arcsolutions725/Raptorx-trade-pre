import { myriadFetchText } from "@/lib/myriad/serverFetch";
import { resolveMyriadMarketsListNetworkId } from "@/lib/myriad/myriadProtocolNetwork";
import { isPredictFunMarketOpen } from "@/lib/predictfun/filterOpenMarkets";
import { normalizePredictFunOutcomes, predictFunDisplayVolumeUsd, type PredictFunApiMarket } from "@/lib/predictfun/mapPredictFunMarketRow";
import { predictFunOutcomePrice01 } from "@/lib/predictfun/predictFunOutcomePrices";
import { predictFunGetJson } from "@/lib/predictfun/serverFetch";
import { getRexmarketsDetailHref } from "@/lib/rexmarkets/marketRoutes";
import type { NewsMarket } from "./types";

export type NewsVenue = NewsMarket["provider"];

const STOP = new Set(["that", "this", "with", "from", "have", "will", "after", "says", "what", "when", "over", "into", "about"]);

export function venueLabel(provider: NewsVenue): string {
  if (provider === "limitless") return "Limitless";
  if (provider === "myriad") return "Myriad";
  if (provider === "predictfun") return "Predict Fun";
  if (provider === "kalshi") return "Kalshi";
  return "Polymarket";
}

function money(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

function endsOn(raw: unknown): string {
  if (raw == null || raw === "") return "";
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function cents01(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 50;
  return Math.max(1, Math.min(99, Math.round(v <= 1 ? v * 100 : v)));
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9$ ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w));
}

export function marketScore(story: string, question: string): number {
  const A = new Set(words(story));
  let n = 0;
  for (const w of words(question)) if (A.has(w)) n += 1;
  return n;
}

export function searchQueryFromStory(text: string): string {
  return words(text).slice(0, 6).join(" ");
}

function keyOf(m: NewsMarket): string {
  return `${m.provider}:${m.id}`;
}

function dedupe(list: NewsMarket[]): NewsMarket[] {
  const seen = new Set<string>();
  const out: NewsMarket[] = [];
  for (const m of list) {
    const k = keyOf(m);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(m);
  }
  return out;
}

async function loadPolymarketPool(): Promise<NewsMarket[]> {
  try {
    const res = await fetch(
      "https://gamma-api.polymarket.com/events?limit=40&active=true&closed=false&order=volume24hr&ascending=false",
      { cache: "no-store", signal: AbortSignal.timeout(7000) },
    );
    if (!res.ok) return [];
    const events = (await res.json()) as Record<string, unknown>[];
    return events.map(mapPolymarketEvent).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

function mapPolymarketEvent(ev: Record<string, unknown>): NewsMarket | null {
  const markets = Array.isArray(ev.markets) ? (ev.markets as Record<string, unknown>[]) : [];
  const first = markets[0] ?? ev;
  const question = String(ev.title || first.question || "").trim();
  const slug = String(ev.slug || ev.id || "");
  if (!question || !slug) return null;
  let yes = 50;
  try {
    const raw = first.outcomePrices;
    const prices = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(prices) && prices[0] != null) yes = cents01(prices[0]);
    else if (first.lastTradePrice != null) yes = cents01(first.lastTradePrice);
  } catch {
    /* keep 50 */
  }
  return {
    question,
    yesCents: yes,
    volume: money(Number(ev.volume24hr || ev.volume || 0)),
    ends: endsOn(ev.endDate),
    href: getRexmarketsDetailHref({ slug }, "polymarket") || `/rexmarkets/polymarket/${encodeURIComponent(slug)}`,
    provider: "polymarket",
    id: slug,
  };
}

async function searchPolymarket(query: string): Promise<NewsMarket[]> {
  if (!query) return [];
  try {
    const res = await fetch(`https://gamma-api.polymarket.com/public-search?q=${encodeURIComponent(query)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { events?: Record<string, unknown>[] };
    return (data.events ?? []).slice(0, 8).map(mapPolymarketEvent).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

function mapLimitless(market: Record<string, unknown>): NewsMarket | null {
  const question = String(market.title || "").trim();
  const slug = String(market.slug || market.id || "").trim();
  if (!question || !slug) return null;
  const prices = Array.isArray(market.prices) ? market.prices : [];
  const volRaw = market.volumeFormatted ?? market.volume ?? 0;
  return {
    question,
    yesCents: cents01(prices[0] ?? 0.5),
    volume: money(Number(volRaw) || 0),
    ends: endsOn(market.expirationDate || market.endDate || market.expiresAt),
    href: getRexmarketsDetailHref({ slug }, "limitless") || `/rexmarkets/limitless/${encodeURIComponent(slug)}`,
    provider: "limitless",
    id: slug,
  };
}

async function loadLimitlessPool(): Promise<NewsMarket[]> {
  try {
    const res = await fetch("https://api.limitless.exchange/markets/active?page=1&limit=40", {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Record<string, unknown>[]; markets?: Record<string, unknown>[] };
    const list = Array.isArray(data.markets) ? data.markets : Array.isArray(data.data) ? data.data : [];
    return list.map(mapLimitless).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

async function searchLimitless(query: string): Promise<NewsMarket[]> {
  if (!query) return [];
  try {
    const params = new URLSearchParams({ page: "1", limit: "12", query });
    const res = await fetch(`https://api.limitless.exchange/markets/search?${params}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Record<string, unknown>[]; markets?: Record<string, unknown>[] };
    const list = Array.isArray(data.markets) ? data.markets : Array.isArray(data.data) ? data.data : [];
    return list.map(mapLimitless).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

function mapMyriad(raw: Record<string, unknown>): NewsMarket | null {
  const question = String(raw.title || "").trim();
  const slug = String(raw.slug || raw.id || "").trim();
  if (!question || !slug) return null;
  const outcomes = Array.isArray(raw.outcomes) ? (raw.outcomes as { price?: number }[]) : [];
  return {
    question,
    yesCents: cents01(outcomes[0]?.price ?? 0.5),
    volume: money(Number(raw.volume24h || raw.volume || 0)),
    ends: endsOn(raw.expiresAt || raw.endDate || raw.expires_at || raw.resolutionDate),
    href: getRexmarketsDetailHref({ slug }, "myriad") || `/rexmarkets/myriad/${encodeURIComponent(slug)}`,
    provider: "myriad",
    id: slug,
  };
}

async function loadMyriadPool(): Promise<NewsMarket[]> {
  try {
    const params = new URLSearchParams({
      page: "1",
      limit: "40",
      sort: "volume_24h",
      order: "desc",
      state: "open",
      trading_model: "all",
      network_id: resolveMyriadMarketsListNetworkId(),
    });
    const res = await myriadFetchText("/markets", params);
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Record<string, unknown>[] };
    return (Array.isArray(data.data) ? data.data : []).map(mapMyriad).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

async function searchMyriad(query: string): Promise<NewsMarket[]> {
  if (!query) return [];
  try {
    const params = new URLSearchParams({
      page: "1",
      limit: "12",
      sort: "volume_24h",
      order: "desc",
      state: "open",
      trading_model: "all",
      keyword: query,
      network_id: resolveMyriadMarketsListNetworkId(),
    });
    const res = await myriadFetchText("/markets", params);
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Record<string, unknown>[] };
    return (Array.isArray(data.data) ? data.data : []).map(mapMyriad).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

function mapPredictFun(raw: PredictFunApiMarket): NewsMarket | null {
  if (!isPredictFunMarketOpen(raw)) return null;
  const question = String(raw.title || raw.question || "").trim();
  const id = String(raw.id || "").trim();
  if (!question || !id) return null;
  const outcomes = normalizePredictFunOutcomes(raw);
  const yes = predictFunOutcomePrice01(outcomes, 1, raw.chancePercentage);
  return {
    question,
    yesCents: cents01(yes),
    volume: money(predictFunDisplayVolumeUsd(raw)),
    ends: endsOn((raw as { endsAt?: unknown; endDate?: unknown }).endsAt || (raw as { endDate?: unknown }).endDate),
    href: getRexmarketsDetailHref({ id }, "predictfun") || `/rexmarkets/predict-fun/${encodeURIComponent(id)}`,
    provider: "predictfun",
    id,
  };
}

async function loadPredictFunPool(): Promise<NewsMarket[]> {
  try {
    const params = new URLSearchParams({
      status: "OPEN",
      sort: "VOLUME_24H_DESC",
      includeStats: "true",
      first: "40",
    });
    const { ok, body } = await predictFunGetJson<{ data?: PredictFunApiMarket[] }>("/markets", params);
    if (!ok) return [];
    return (Array.isArray(body?.data) ? body.data : []).map(mapPredictFun).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

async function searchPredictFun(query: string): Promise<NewsMarket[]> {
  if (!query) return [];
  try {
    const params = new URLSearchParams({
      query,
      limit: "12",
      includeStats: "true",
      includeResolved: "false",
    });
    const { ok, body } = await predictFunGetJson("/search", params);
    if (!ok) return [];
    const data = body && typeof body === "object" ? (body as { data?: unknown }).data : null;
    const list = Array.isArray(data)
      ? (data as PredictFunApiMarket[])
      : data && typeof data === "object" && Array.isArray((data as { markets?: unknown }).markets)
        ? ((data as { markets: PredictFunApiMarket[] }).markets)
        : [];
    return list.map(mapPredictFun).filter((m): m is NewsMarket => !!m);
  } catch {
    return [];
  }
}

export async function loadNewsroomMarketPool(): Promise<NewsMarket[]> {
  const [polymarket, limitless, myriad, predictfun] = await Promise.all([
    loadPolymarketPool(),
    loadLimitlessPool(),
    loadMyriadPool(),
    loadPredictFunPool(),
  ]);
  return dedupe([...polymarket, ...limitless, ...myriad, ...predictfun]);
}

export async function searchNewsroomMarkets(query: string): Promise<NewsMarket[]> {
  const q = query.trim();
  if (!q) return [];
  const [polymarket, limitless, myriad, predictfun] = await Promise.all([
    searchPolymarket(q),
    searchLimitless(q),
    searchMyriad(q),
    searchPredictFun(q),
  ]);
  return dedupe([...polymarket, ...limitless, ...myriad, ...predictfun]);
}

export function rankMarketsForStory(text: string, pool: NewsMarket[]): NewsMarket[] {
  return pool
    .map((m) => ({ m, n: marketScore(text, m.question) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.m);
}

export function closestMarketForStory(text: string, pool: NewsMarket[]): NewsMarket | null {
  if (!pool.length) return null;
  return [...pool].sort((a, b) => marketScore(text, b.question) - marketScore(text, a.question))[0] ?? null;
}

export function pulseFromPool(pool: NewsMarket[]): NewsMarket[] {
  const venues: NewsVenue[] = ["polymarket", "limitless", "myriad", "predictfun"];
  const out: NewsMarket[] = [];
  for (const venue of venues) {
    out.push(...pool.filter((m) => m.provider === venue).slice(0, 2));
  }
  return out;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}
