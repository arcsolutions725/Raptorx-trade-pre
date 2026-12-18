/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Ranked Base token lists for Claw ("top Base tokens by volume", "biggest gainers today", "newest
 * tokens"). Reads the same list the screener shows (/api/trending, in-process), which falls back to
 * GeckoTerminal when the primary provider is unavailable, then ranks it by the metric asked for.
 */
import { POST as trendingPOST } from "@/app/api/trending/route";

export type TopTokensMetric = "volume" | "market_cap" | "liquidity" | "gainers" | "losers" | "newest";

export type TopTokensIntent = { metric: TopTokensMetric; limit: number };

export type TopTokenRow = {
  rank: number;
  symbol: string;
  name: string;
  tokenAddress: string;
  priceUsd?: number;
  marketCap?: number;
  liquidityUsd?: number;
  volume24h?: number;
  priceChange24h?: number;
  ageDays?: number;
};

const RANKING = /\b(top|best|biggest|largest|highest|most|leading|hottest|trending|ranked|ranking|leaderboard|gainers?|losers?|movers?|pumping|dumping|newest|new(ly)? (listed|launched))\b/i;
const SUBJECT = /\b(tokens?|coins?|memecoins?|memes?|cryptos?|assets?|gainers?|losers?|movers?)\b/i;
/** "What's trending on Base?" names no tokens but still asks for the list. */
const BASE_LIST = /\b(trending|hottest|pumping|dumping)\b.*\bbase\b|\bbase\b.*\b(trending|hottest|pumping|dumping)\b/i;
const NOT_TOKENS = /\b(prediction|polymarket|kalshi|limitless|myriad|predict\.?fun|odds|bets?|events?|wallets?|holders?|traders?|nfts?)\b/i;

/** A question asking for a ranked list of Base tokens, and the metric to rank by. */
export function detectTopTokensIntent(text: string): TopTokensIntent | null {
  const t = (text || "").trim();
  if (!t || t.length > 240) return null;
  if (/0x[a-fA-F0-9]{40}/.test(t) || NOT_TOKENS.test(t)) return null;
  if (!RANKING.test(t) || !(SUBJECT.test(t) || BASE_LIST.test(t))) return null;
  const lower = t.toLowerCase();
  const metric: TopTokensMetric =
    /\blosers?\b|\bdumping\b|\bbiggest (drops?|losses|decliners?)\b|\bdown the most\b/.test(lower)
      ? "losers"
      : /\bgainers?\b|\bpumping\b|\bmovers?\b|\bbiggest (gains?|risers?|pumps?)\b|\bup the most\b|\bprice change\b/.test(lower)
        ? "gainers"
        : /\bnew(est)?\b|\brecent(ly)?\b|\blaunch(ed|es)?\b|\blisted\b/.test(lower)
          ? "newest"
          : /\bliquidity\b|\btvl\b/.test(lower)
            ? "liquidity"
            : /\bmarket ?cap\b|\bmcap\b|\bmc\b|\bbiggest\b|\blargest\b|\bvaluation\b/.test(lower)
              ? "market_cap"
              : "volume";
  const n = Number(lower.match(/\b(?:top|best|biggest|largest)\s+(\d{1,2})\b/)?.[1] ?? lower.match(/\b(\d{1,2})\s+(?:tokens?|coins?|gainers|losers)\b/)?.[1]);
  const limit = Number.isFinite(n) && n > 0 ? Math.min(n, 25) : 10;
  return { metric, limit };
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** The ranked list itself; null when the list can't be read right now. */
export async function fetchTopBaseTokens(intent: TopTokensIntent): Promise<{
  metric: TopTokensMetric;
  rows: TopTokenRow[];
} | null> {
  const sort_by =
    intent.metric === "market_cap"
      ? "mc"
      : intent.metric === "liquidity"
        ? "liquidity"
        : intent.metric === "gainers" || intent.metric === "losers"
          ? "price_change_24h_percent"
          : intent.metric === "newest"
            ? "recent_listing_time"
            : "v24hUSD";
  const req = new Request("http://internal/api/trending", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chain: "base",
      limit: 100,
      offset: 0,
      sort_by,
      sort_type: intent.metric === "losers" ? "asc" : "desc",
      // Price moves and new listings on thin pools are noise.
      min_liquidity: intent.metric === "volume" || intent.metric === "market_cap" ? 100 : 25_000,
      include_creation: intent.metric === "newest",
      verified_only: false,
    }),
  });
  const res = await trendingPOST(req as any).catch(() => null);
  if (!res?.ok) return null;
  const json: any = await res.json().catch(() => null);
  const items: any[] = Array.isArray(json?.items) ? json.items : [];
  const now = Date.now();
  const rows = items
    .filter((it) => it?.tokenAddress && it?.symbol)
    .map((it) => {
      const created = num(it.createdAt);
      const createdMs = created ? (created < 1e12 ? created * 1000 : created) : undefined;
      return {
        symbol: String(it.symbol),
        name: String(it.name || it.symbol),
        tokenAddress: String(it.tokenAddress),
        priceUsd: num(it.usdPrice),
        marketCap: num(it.marketCap),
        liquidityUsd: num(it.liquidityUsd),
        volume24h: num(it.totalVolume?.["24h"]),
        priceChange24h: num(it.pricePercentChange?.["24h"]),
        ageDays: createdMs ? Math.max(0, Math.round((now - createdMs) / 86_400_000)) : undefined,
        createdMs,
      };
    });
  // The backup source can only sort by volume or price change, so rank here by the metric asked for.
  const key: Record<TopTokensMetric, (r: (typeof rows)[number]) => number> = {
    volume: (r) => r.volume24h ?? -Infinity,
    market_cap: (r) => r.marketCap ?? -Infinity,
    liquidity: (r) => r.liquidityUsd ?? -Infinity,
    gainers: (r) => r.priceChange24h ?? -Infinity,
    losers: (r) => -(r.priceChange24h ?? Infinity),
    newest: (r) => r.createdMs ?? -Infinity,
  };
  const ranked = [...rows]
    .filter((r) => Number.isFinite(key[intent.metric](r)))
    .sort((a, b) => key[intent.metric](b) - key[intent.metric](a))
    .slice(0, intent.limit)
    .map(({ createdMs: _c, ...r }, i) => ({ rank: i + 1, ...r }));
  return ranked.length ? { metric: intent.metric, rows: ranked } : null;
}
