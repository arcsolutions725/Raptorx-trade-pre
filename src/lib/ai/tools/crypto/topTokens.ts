/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Ranked Base token lists for Claw ("top Base tokens by volume", "biggest gainers today", "newest
 * tokens"). Reads the same list the screener shows (/api/trending, in-process), which falls back to
 * GeckoTerminal when the primary provider is unavailable, then ranks it by the metric asked for.
 */
import { POST as trendingPOST } from "@/app/api/trending/route";
import { classifyTokenSectors, warmTokenSectors, type TokenSector } from "./tokenSectors";

export type TopTokensMetric = "volume" | "market_cap" | "liquidity" | "gainers" | "losers" | "movers" | "newest";

/** Sectors a question can ask for ("what memes moved", "how are majors doing"). */
export type AskedSector = Extract<TokenSector, "meme" | "ai_agent" | "major" | "stablecoin" | "rwa" | "defi">;

export type TopTokensIntent = { metric: TopTokensMetric; limit: number; sector?: AskedSector };

export type TopTokenRow = {
  rank: number;
  symbol: string;
  name: string;
  tokenAddress: string;
  logo?: string;
  priceUsd?: number;
  marketCap?: number;
  liquidityUsd?: number;
  volume24h?: number;
  priceChange24h?: number;
  ageDays?: number;
  sector?: TokenSector;
};

const RANKING = /\b(top|best|biggest|largest|highest|most|leading|hottest|trending|ranked|ranking|leaderboard|gainers?|losers?|movers?|pumping|dumping|newest|new(ly)? (listed|launched))\b/i;
const SUBJECT = /\b(tokens?|coins?|memecoins?|memes?|cryptos?|assets?|gainers?|losers?|movers?)\b/i;
/** "What's trending on Base?" names no tokens but still asks for the list. */
const BASE_LIST = /\b(trending|hottest|pumping|dumping)\b.*\bbase\b|\bbase\b.*\b(trending|hottest|pumping|dumping)\b/i;
const NOT_TOKENS = /\b(prediction|polymarket|kalshi|limitless|myriad|predict\.?fun|odds|bets?|events?|wallets?|holders?|traders?|nfts?)\b/i;

const SECTOR_WORDS: [AskedSector, RegExp][] = [
  ["ai_agent", /\bai[- ]?agents?\b|\bagent (tokens?|coins?)\b|\bvirtuals agents?\b|\bai (tokens?|coins?)\b/i],
  ["meme", /\bmeme ?(coins?|tokens?)?\b|\bmemecoins?\b|\bmemes\b|\bdegen (plays?|coins?|tokens?)\b/i],
  ["major", /\bmajors?\b|\bblue[- ]?chips?\b|\blarge[- ]?caps?\b/i],
  ["stablecoin", /\bstable ?coins?\b|\bstables\b/i],
  ["rwa", /\btokeni[sz]ed (stocks?|equities|assets)\b|\bstock tokens?\b|\brwas?\b|\breal[- ]world assets?\b/i],
  ["defi", /\bdefi\b/i],
];
/** Price action words: with a sector, enough to ask for the list ("what memes moved today"). */
const MOVE =
  /\b(mov(ed|ing|ers?|es?)|pump(ed|ing|s)?|dump(ed|ing|s)?|ran|running|rall(y|ied|ying)|rip(ped|ping)?|mooned|moon(ing)?|crash(ed|ing)?|perform(ed|ing|ance)?|doing|happening|action|up|down|gain(ed|ing|s)?|los(t|ing|ses)|green|red|hot|trending)\b/i;
const WINDOW = /\b(24 ?h(ours?|rs?)?|today|yesterday|past|last|this (week|morning|evening)|right now|now)\b/i;

const UP = /\bgainers?\b|\bpump(ed|ing|s)?\b|\bbiggest (gains?|risers?|pumps?)\b|\bup the most\b|\bwent up\b|\bare up\b|\bgreen\b|\bmoon(ed|ing)?\b|\bran\b|\brall(y|ied)\b/;
const DOWN = /\blosers?\b|\bdump(ed|ing|s)?\b|\bbiggest (drops?|losses|decliners?)\b|\bdown the most\b|\bwent down\b|\bare down\b|\bred\b|\bcrash(ed|ing)?\b|\blost\b/;

/** A question asking for a ranked list of Base tokens (optionally one sector), and the metric to rank by. */
export function detectTopTokensIntent(text: string): TopTokensIntent | null {
  const t = (text || "").trim();
  if (!t || t.length > 240) return null;
  if (/0x[a-fA-F0-9]{40}/.test(t) || NOT_TOKENS.test(t)) return null;
  const lower = t.toLowerCase();
  const sector = SECTOR_WORDS.find(([, re]) => re.test(t))?.[0];
  const asksList = sector
    ? RANKING.test(t) || MOVE.test(lower.replace(/\bwhat'?s up\b/g, "")) || WINDOW.test(t) || /\b(which|what|list|show)\b/.test(lower)
    : (RANKING.test(t) || /\bmov(ed|ing)\b/.test(lower)) && (SUBJECT.test(t) || BASE_LIST.test(t));
  if (!asksList) return null;
  // "What is a memecoin?" asks for a definition, not the list.
  if (sector && /^\s*(what|who) (is|are) (a |an )?(meme|memecoin|ai agent|stable ?coin|rwa|defi)s?\b[^,]*\??\s*$/i.test(t)) return null;

  const up = UP.test(lower);
  const down = DOWN.test(lower);
  const metric: TopTokensMetric =
    down && !up
      ? "losers"
      : up && !down
        ? "gainers"
        : /\bmov(ed|ing|ers?|es?)\b|\bperform(ed|ing|ance)?\b|\bdoing\b|\baction\b|\bhappening\b/.test(lower) || (up && down)
          ? "movers"
          : /\bnew(est)?\b|\brecent(ly)?\b|\blaunch(ed|es)?\b|\blisted\b/.test(lower)
            ? "newest"
            : /\bliquidity\b|\btvl\b/.test(lower)
              ? "liquidity"
              : /\bmarket ?cap\b|\bmcap\b|\bmc\b|\bbiggest\b|\blargest\b|\bvaluation\b/.test(lower)
                ? "market_cap"
                : /\bvolumes?\b|\bmost traded\b|\bmost active\b/.test(lower) || !sector
                  ? "volume"
                  : "movers";
  const n = Number(lower.match(/\b(?:top|best|biggest|largest)\s+(\d{1,2})\b/)?.[1] ?? lower.match(/\b(\d{1,2})\s+(?:tokens?|coins?|gainers|losers|memes?|memecoins?)\b/)?.[1]);
  const limit = Number.isFinite(n) && n > 0 ? Math.min(n, 25) : 10;
  return sector ? { metric, limit, sector } : { metric, limit };
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

export type TopTokensResult = {
  metric: TopTokensMetric;
  sector?: AskedSector;
  /** The ranked list (gainers for "movers"). */
  rows: TopTokenRow[];
  /** "movers" only: the biggest drops. */
  losers?: TopTokenRow[];
  /** Screener rows looked at, and how many were in the sector asked for. */
  scanned: number;
  inSector?: number;
  /** Sector asked for but nothing qualified: the biggest moves of the whole list (no stablecoins). */
  fallback?: { gainers: TopTokenRow[]; losers: TopTokenRow[] };
};

/** A sector's movers need trading behind them; a 4,000% move on a $300 pool is noise. */
const MOVER_MIN_VOLUME = 10_000;
const SECTOR_PAGES = 3;

async function screenerPage(body: Record<string, unknown>): Promise<any[]> {
  const req = new Request("http://internal/api/trending", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chain: "base", verified_only: false, ...body }),
  });
  const res = await trendingPOST(req as any).catch(() => null);
  if (!res?.ok) return [];
  const json: any = await res.json().catch(() => null);
  return Array.isArray(json?.items) ? json.items : [];
}

/** The ranked list itself; null when the list can't be read right now. */
export async function fetchTopBaseTokens(intent: TopTokensIntent): Promise<TopTokensResult | null> {
  const sort_by = intent.sector
    ? // A sector is a slice of the active list: the most traded tokens, ranked here.
      "v24hUSD"
    : intent.metric === "market_cap"
      ? "mc"
      : intent.metric === "liquidity"
        ? "liquidity"
        : intent.metric === "gainers" || intent.metric === "losers"
          ? "price_change_24h_percent"
          : intent.metric === "newest"
            ? "recent_listing_time"
            : "v24hUSD";
  const body = {
    limit: 100,
    sort_by,
    sort_type: intent.metric === "losers" && !intent.sector ? "asc" : "desc",
    // Price moves and new listings on thin pools are noise.
    min_liquidity: !intent.sector && (intent.metric === "volume" || intent.metric === "market_cap") ? 100 : 25_000,
    include_creation: intent.metric === "newest" || !!intent.sector,
  };
  // The CoinGecko categories load while the screener pages do.
  if (intent.sector) warmTokenSectors();
  // Volume pages load in parallel (sorting the screener by price change with a liquidity floor takes 15-30 s).
  const pages = await Promise.all(
    Array.from({ length: intent.sector ? SECTOR_PAGES : 1 }, (_, page) => screenerPage({ ...body, offset: page * 100 })),
  );
  const items: any[] = [];
  const seen = new Set<string>();
  for (const it of pages.flat()) {
    const key = String(it?.tokenAddress || "").toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      items.push(it);
    }
  }
  if (!items.length) return null;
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
        logo: typeof it.logo === "string" && it.logo ? it.logo : undefined,
        priceUsd: num(it.usdPrice),
        marketCap: num(it.marketCap),
        liquidityUsd: num(it.liquidityUsd),
        volume24h: num(it.totalVolume?.["24h"]),
        priceChange24h: num(it.pricePercentChange?.["24h"]),
        ageDays: createdMs ? Math.max(0, Math.round((now - createdMs) / 86_400_000)) : undefined,
        createdMs,
      };
    });
  // Every answer gets the sector labels; DeepSeek only runs when a sector was asked for.
  const sectors = await classifyTokenSectors(rows, {
    useAi: !!intent.sector,
    cgWaitMs: intent.sector ? 4_000 : 1_000,
  }).catch(() => null);
  const labelled = rows.map((r) => ({ ...r, sector: sectors?.get(r.tokenAddress.toLowerCase()) }));
  const pool = intent.sector ? labelled.filter((r) => r.sector === intent.sector) : labelled;

  // The backup source can only sort by volume or price change, so rank here by the metric asked for.
  const key: Record<TopTokensMetric, (r: (typeof labelled)[number]) => number> = {
    volume: (r) => r.volume24h ?? -Infinity,
    market_cap: (r) => r.marketCap ?? -Infinity,
    liquidity: (r) => r.liquidityUsd ?? -Infinity,
    gainers: (r) => r.priceChange24h ?? -Infinity,
    losers: (r) => -(r.priceChange24h ?? Infinity),
    movers: (r) => r.priceChange24h ?? -Infinity,
    newest: (r) => r.createdMs ?? -Infinity,
  };
  const priceMetric = intent.metric === "gainers" || intent.metric === "losers" || intent.metric === "movers";
  const eligible = pool.filter(
    (r) => !(intent.sector && priceMetric) || (r.volume24h ?? 0) >= MOVER_MIN_VOLUME,
  );
  const rank = (metric: TopTokensMetric, list: typeof eligible, limit: number) =>
    [...list]
      .filter((r) => Number.isFinite(key[metric](r)))
      .sort((a, b) => key[metric](b) - key[metric](a))
      .slice(0, limit)
      .map(({ createdMs: _c, ...r }, i) => ({ rank: i + 1, ...r }));

  const base = { metric: intent.metric, sector: intent.sector, scanned: rows.length, inSector: intent.sector ? pool.length : undefined };
  const half = Math.max(3, Math.ceil(intent.limit / 2));
  // Half each way; when one side is empty the other gets the whole limit.
  const split = (list: typeof eligible) => {
    const gainers = rank("gainers", list.filter((r) => (r.priceChange24h ?? 0) > 0), intent.limit);
    const losers = rank("losers", list.filter((r) => (r.priceChange24h ?? 0) < 0), intent.limit);
    if (!gainers.length || !losers.length) return { gainers, losers };
    return { gainers: gainers.slice(0, half), losers: losers.slice(0, half) };
  };
  const fallback = () =>
    split(labelled.filter((r) => r.sector !== "stablecoin" && (r.volume24h ?? 0) >= MOVER_MIN_VOLUME));

  if (intent.metric === "movers") {
    const { gainers, losers } = split(eligible);
    if (!gainers.length && !losers.length) return intent.sector ? { ...base, rows: [], losers: [], fallback: fallback() } : null;
    return { ...base, rows: gainers, losers };
  }
  const ranked = rank(intent.metric, eligible, intent.limit);
  if (!ranked.length) return intent.sector ? { ...base, rows: [], fallback: fallback() } : null;
  return { ...base, rows: ranked };
}
