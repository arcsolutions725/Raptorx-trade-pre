// app/api/trending/route.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { enrichWithCreation } from "@/lib/birdeyeTokenCreationInfo";
import { applyDexMarketOverlay, getDexMarketData, withNativeMarketCap } from "@/lib/dexscreenerMarketData";
import { shouldKeepTrendingToken } from "@/lib/trendingQuality";
import {
  coinGeckoBackupTokens,
  mergeBackupTokens,
  sortBackupTokens,
  type BackupToken,
} from "@/lib/trendingBackupList";
import { majorForQuery, realSearchTokens, searchOrder } from "@/lib/tokenSearchQuality";
import { getMarkets, getTokenInfo } from "@/lib/trading/market";
import type { Address } from "viem";

export const dynamic = "force-dynamic";
/** The first count of a chain's list (`count_only`) reads up to 100 upstream pages. */
export const maxDuration = 60;

// ------- Upstreams -------
/** Uniblock Direct API (Birdeye provider) for token list + token data used by screener table. */
const UNIBLOCK_BIRDEYE_BASE = "https://api.uniblock.dev/direct/v1/Birdeye";
/** Token list: V3. */
const BIRDEYE_TOKENLIST_V3 = `${UNIBLOCK_BIRDEYE_BASE}/defi/v3/token/list`;
const BIRDEYE_V3_SEARCH = `${UNIBLOCK_BIRDEYE_BASE}/defi/v3/search`;
const BIRDEYE_TOKEN_OVERVIEW = `${UNIBLOCK_BIRDEYE_BASE}/defi/token_overview`;
// Birdeye token list V3: https://docs.birdeye.so/reference/get-defi-v3-token-list
const BIRDEYE_V3_LIST_MAX = 100; // limit 1..100
const BIRDEYE_V3_OFFSET_LIMIT_MAX_SUM = 10000; // offset + limit <= 10000

/** Legacy V1 sort_by → V3 sort_by */
const BIRDEYE_V3_SORT_LEGACY: Record<string, string> = {
  mc: "market_cap",
  v24hUSD: "volume_24h_usd",
  v24hChangePercent: "volume_24h_change_percent",
  liquidity: "liquidity",
};

const BIRDEYE_V3_SORT_ALLOWED = new Set([
  "liquidity",
  "market_cap",
  "fdv",
  "recent_listing_time",
  "last_trade_unix_time",
  "holder",
  "volume_1m_usd",
  "volume_5m_usd",
  "volume_30m_usd",
  "volume_1h_usd",
  "volume_2h_usd",
  "volume_4h_usd",
  "volume_8h_usd",
  "volume_24h_usd",
  "volume_7d_usd",
  "volume_30d_usd",
  "volume_1m_change_percent",
  "volume_5m_change_percent",
  "volume_30m_change_percent",
  "volume_1h_change_percent",
  "volume_2h_change_percent",
  "volume_4h_change_percent",
  "volume_8h_change_percent",
  "volume_24h_change_percent",
  "volume_7d_change_percent",
  "volume_30d_change_percent",
  "price_change_1m_percent",
  "price_change_5m_percent",
  "price_change_30m_percent",
  "price_change_1h_percent",
  "price_change_2h_percent",
  "price_change_4h_percent",
  "price_change_8h_percent",
  "price_change_24h_percent",
  "price_change_7d_percent",
  "price_change_30d_percent",
  "trade_1m_count",
  "trade_5m_count",
  "trade_30m_count",
  "trade_1h_count",
  "trade_2h_count",
  "trade_4h_count",
  "trade_8h_count",
  "trade_24h_count",
  "trade_7d_count",
  "trade_30d_count",
]);

function birdeyeV3SortBy(fromClient: string): string {
  if (BIRDEYE_V3_SORT_LEGACY[fromClient]) {
    return BIRDEYE_V3_SORT_LEGACY[fromClient];
  }
  if (BIRDEYE_V3_SORT_ALLOWED.has(fromClient)) return fromClient;
  return "volume_24h_usd";
}

function clampBirdeyeV3OffsetLimit(
  offset: number,
  limit: number
): { offset: number; limit: number } {
  const o = Math.max(
    0,
    Math.min(Math.floor(offset), BIRDEYE_V3_OFFSET_LIMIT_MAX_SUM - 1)
  );
  const maxLimit = Math.max(1, BIRDEYE_V3_OFFSET_LIMIT_MAX_SUM - o);
  const l = Math.min(
    Math.max(1, Math.floor(limit)),
    BIRDEYE_V3_LIST_MAX,
    maxLimit
  );
  return { offset: o, limit: l };
}

// ------- Types -------
type ListOk = {
  ok: true;
  tokens: any[];
  meta: {
    /** V3 often omits global total; use hasNext + offset for pagination */
    total: number | undefined;
    updateUnixTime: number | null;
    updateTime: string | null;
    hasNext?: boolean;
    /** Actual limit sent to Birdeye (after offset+limit clamp) */
    pageLimit: number;
  };
};
type ListErr = { ok: false; error: string; status: number };
type ListResult = ListOk | ListErr;
// ------- Utils -------
function createLimiter(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    active--;
    if (queue.length) queue.shift()!();
  };
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = async () => {
        active++;
        try {
          resolve(await fn());
        } catch (e) {
          reject(e);
        } finally {
          next();
        }
      };
      if (active < concurrency) start();
      else queue.push(start);
    });
  };
}

function coerceFiniteNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return undefined;
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** Drop absurd FDV/manipulation rows (huge mcap vs negligible liquidity). */
function passesSearchLiquiditySanity(t: any): boolean {
  const mc = coerceFiniteNumber(t?.marketCap) ?? 0;
  const liq = coerceFiniteNumber(t?.liquidityUsd) ?? 0;
  if (!(mc > 0)) return true;
  if (mc >= 1e12 && liq < 5000) return false;
  if (
    mc >= 1e9 &&
    liq >= 0 &&
    liq < 200 &&
    mc / Math.max(liq, 1e-12) > 5e7
  ) {
    return false;
  }
  if (mc > 5e7 && liq > 0 && liq < 40) return false;
  return true;
}

function applyTickerSearchResultFilter(rows: any[]): any[] {
  if (!rows.length) return [];
  // Search must include unverified memecoins (LOOKSMAX, etc.). Only drop
  // absurd FDV / no-liquidity impersonators — not Jupiter/Birdeye verified-only.
  return rows.filter(passesSearchLiquiditySanity);
}

function filterValidMarketCap(tokens: any[]): any[] {
  return tokens.filter((token) => {
    const mc = coerceFiniteNumber(token?.marketCap);
    if (mc !== undefined && mc > 0) return true;
    const liq = coerceFiniteNumber(token?.liquidityUsd);
    if (liq !== undefined && liq > 0) return true;
    const vol = coerceFiniteNumber(token?.totalVolume?.["24h"]);
    return vol !== undefined && vol > 0;
  });
}

function toInt(val: any, def: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number.parseInt(String(val), 10);
  if (Number.isFinite(n)) return Math.min(max, Math.max(min, n));
  return def;
}

function addressKey(address: string): string {
  return String(address || "").trim().toLowerCase();
}

function dedupeByAddress(items: any[]) {
  if (!items.length) return items; // Early return for empty arrays

  const seen = new Set<string>();
  const out: any[] = [];

  for (const it of items) {
    const addr = (it?.tokenAddress || "").toLowerCase();
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    out.push(it);
  }
  return out;
}

// ------- Normalizers -------
function normalizeBirdeyeTokenOverview(data: any, chain: string) {
  const address = data?.address ?? data?.mint ?? null;
  const price = coerceFiniteNumber(data?.price);

  const marketCap =
    coerceFiniteNumber(data?.mc) ??
    coerceFiniteNumber(data?.market_cap) ??
    coerceFiniteNumber(data?.marketCap) ??
    coerceFiniteNumber(data?.realMc);

  const liquidityUsd = coerceFiniteNumber(data?.liquidity);

  const v24hUSD =
    coerceFiniteNumber(data?.v24hUSD) ??
    coerceFiniteNumber(data?.volume24hUSD) ??
    coerceFiniteNumber(data?.volume_24h_usd);

  const priceChange24h =
    coerceFiniteNumber(data?.price_change_24h_percent) ??
    coerceFiniteNumber(data?.priceChange24hPercent) ??
    coerceFiniteNumber(data?.priceChange24h);

  const volumeChange24h =
    coerceFiniteNumber(data?.volume_24h_change_percent) ??
    coerceFiniteNumber(data?.v24hChangePercent);

  const lastTradeUnixTime = coerceFiniteNumber(data?.lastTradeUnixTime);

  const createdAt =
    coerceFiniteNumber(data?.createdAt) ??
    coerceFiniteNumber(data?.creationTime) ??
    coerceFiniteNumber(data?.creationTimestamp) ??
    coerceFiniteNumber(data?.deployTime);

  const decimalsRawOv = coerceFiniteNumber(data?.decimals);
  const decimalsOv =
    decimalsRawOv !== undefined ? Math.trunc(decimalsRawOv) : undefined;

  return {
    chainId: chain,
    tokenAddress: address || undefined,
    name: data?.name ?? undefined,
    uniqueName: null,
    symbol: data?.symbol ?? undefined,
    decimals: decimalsOv,
    logo: data?.logoURI ?? data?.logo ?? undefined,

    usdPrice: price,
    marketCap,
    liquidityUsd,

    pricePercentChange: { "24h": priceChange24h },
    volumePercentChange: { "24h": volumeChange24h },
    totalVolume: { "24h": v24hUSD },

    createdAt, // Try from overview first, then enriched via creation_info
    lastTradeUnixTime,

    rank: coerceFiniteNumber(data?.rank),
  } as any;
}

function normalizeTokenlistToken(t: any, chain: string) {
  const address = t?.address ?? t?.mint ?? null;
  const price = coerceFiniteNumber(t?.price);

  const marketCap =
    coerceFiniteNumber(t?.mc) ??
    coerceFiniteNumber(t?.market_cap) ??
    coerceFiniteNumber(t?.marketcap) ??
    coerceFiniteNumber(t?.fdv);

  const liquidityUsd = coerceFiniteNumber(t?.liquidity);

  const v24hUSD =
    coerceFiniteNumber(t?.v24hUSD) ??
    coerceFiniteNumber(t?.volume24hUSD) ??
    coerceFiniteNumber(t?.volume_24h_usd);

  const priceChange24h =
    coerceFiniteNumber(t?.price_change_24h_percent) ??
    coerceFiniteNumber(t?.price24hChangePercent) ??
    coerceFiniteNumber(t?.priceChange24hPercent) ??
    coerceFiniteNumber(t?.priceChange24h);

  const volumeChange24h =
    coerceFiniteNumber(t?.volume_24h_change_percent) ??
    coerceFiniteNumber(t?.v24hChangePercent);

  const lastTradeUnixTime =
    coerceFiniteNumber(t?.lastTradeUnixTime) ??
    coerceFiniteNumber(t?.last_trade_unix_time);

  const createdAt =
    coerceFiniteNumber(t?.createdAt) ??
    coerceFiniteNumber(t?.creationTime) ??
    coerceFiniteNumber(t?.creationTimestamp) ??
    coerceFiniteNumber(t?.deployTime) ??
    coerceFiniteNumber(t?.recent_listing_time);

  const decimalsRaw = coerceFiniteNumber(t?.decimals);
  const decimals =
    decimalsRaw !== undefined ? Math.trunc(decimalsRaw) : undefined;

  const verified =
    typeof t?.verified === "boolean"
      ? t.verified
      : typeof t?.is_verified === "boolean"
        ? t.is_verified
        : undefined;

  return {
    chainId: chain,
    tokenAddress: address || undefined,
    name: t?.name ?? undefined,
    uniqueName: null,
    symbol: t?.symbol ?? t?.symbols ?? undefined,
    decimals,
    logo: t?.logoURI ?? t?.logo_uri ?? undefined,

    usdPrice: price,
    marketCap,
    liquidityUsd,

    pricePercentChange: { "24h": priceChange24h },
    volumePercentChange: { "24h": volumeChange24h },
    totalVolume: { "24h": v24hUSD },

    createdAt,
    lastTradeUnixTime,

    rank: coerceFiniteNumber(t?.rank),
    verified,
  } as any;
}function trendingMetricForV3Sort(row: any, sortV3: string): number {
  const tv = row?.totalVolume ?? {};
  const ppc = row?.pricePercentChange ?? {};
  const vpc = row?.volumePercentChange ?? {};
  const ck = sortV3;

  if (ck === "liquidity") return row?.liquidityUsd ?? 0;
  if (ck === "market_cap") return row?.marketCap ?? 0;
  if (ck === "fdv") return row?.fdv ?? row?.marketCap ?? 0;
  if (ck === "recent_listing_time") return row?.createdAt ?? 0;
  if (ck === "last_trade_unix_time") return row?.lastTradeUnixTime ?? 0;
  if (ck === "holder") return row?.holders ?? 0;

  if (ck.startsWith("volume_") && ck.endsWith("_usd")) {
    if (ck.includes("24h") || ck.includes("7d") || ck.includes("30d"))
      return tv?.["24h"] ?? 0;
    if (ck.includes("1h") || ck.includes("2h"))
      return tv?.["1h"] ?? tv?.["6h"] ?? 0;
    if (ck.includes("30m") || ck.includes("5m") || ck.includes("1m"))
      return tv?.["5m"] ?? 0;
    if (ck.includes("4h") || ck.includes("8h")) return tv?.["6h"] ?? 0;
    return tv?.["24h"] ?? 0;
  }

  if (ck.startsWith("price_change_") && ck.endsWith("_percent")) {
    if (ck.includes("24h") || ck.includes("7d") || ck.includes("30d"))
      return ppc?.["24h"] ?? 0;
    if (ck.includes("1h") || ck.includes("2h") || ck.includes("4h"))
      return ppc?.["1h"] ?? ppc?.["24h"] ?? 0;
    return ppc?.["24h"] ?? 0;
  }

  if (ck.startsWith("volume_") && ck.endsWith("_change_percent")) {
    if (ck.includes("24h") || ck.includes("7d") || ck.includes("30d"))
      return vpc?.["24h"] ?? 0;
    if (ck.includes("1h")) return vpc?.["1h"] ?? vpc?.["24h"] ?? 0;
    return vpc?.["24h"] ?? 0;
  }

  if (ck.startsWith("trade_") && ck.endsWith("_count")) return 0;

  return tv?.["24h"] ?? row?.marketCap ?? 0;
}

function sortTrendingRowsForV3(
  rows: any[],
  sortV3: string,
  sort_type: "asc" | "desc"
) {
  const mul = sort_type === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const va = trendingMetricForV3Sort(a, sortV3);
    const vb = trendingMetricForV3Sort(b, sortV3);
    if (va !== vb) return mul * (va > vb ? 1 : va < vb ? -1 : 0);
    const ma = a?.marketCap ?? 0;
    const mb = b?.marketCap ?? 0;
    if (ma !== mb) return mul * (ma > mb ? 1 : ma < mb ? -1 : 0);
    return String(a?.tokenAddress ?? "").localeCompare(
      String(b?.tokenAddress ?? "")
    );
  });
}

/**
 * Replace the rendered market numbers with DexScreener's, so the Mcap column
 * agrees with the DexScreener chart the user opens from that row. See
 * `dexscreenerMarketData.ts` — Birdeye still decides *which* tokens appear and in
 * what order; it just no longer decides what the market cap is.
 *
 * Sorting is re-applied for market-cap sorts, otherwise the page would be ordered
 * by Birdeye's `mc` while displaying DexScreener's — visibly out of order.
 */
async function applyLiveMarketData(
  items: any[],
  chain: string,
  sort_by: string,
  sort_type: "asc" | "desc"
): Promise<any[]> {
  const overlaid = await applyDexMarketOverlay(items, chain);
  const sortV3 = birdeyeV3SortBy(sort_by);
  if (sortV3 === "market_cap" || sortV3 === "fdv") {
    sortTrendingRowsForV3(overlaid, sortV3, sort_type);
  }
  return overlaid;
}/** What a person sees when a list call fails. Never the upstream JSON or a billing link. */
function publicTrendingError(status: number, raw: string): string {
  if (status === 429 || /compute unit|uniblock|statusCode"\s*:\s*429/i.test(raw)) {
    return "The token list is busy right now. Try this page again in a moment.";
  }
  const text = raw.trim();
  if (!text || text.startsWith("{") || text.length > 160) {
    return "Couldn't load this page. Try again.";
  }
  return text;
}

// ------- Upstream fetchers -------
async function fetchBirdeyeTokenlistUncached(opts: {
  chain: string;
  limit: number;
  offset: number;
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
  ui_amount_mode: "raw" | "scaled";
  apiKey: string;
  /** Give up on a call that takes longer. */
  timeoutMs?: number;
}): Promise<ListResult> {
  const {
    chain,
    limit,
    offset,
    sort_by,
    sort_type,
    min_liquidity,
    ui_amount_mode,
    apiKey,
  } = opts;

  const sortV3 = birdeyeV3SortBy(sort_by);
  const { offset: off, limit: lim } = clampBirdeyeV3OffsetLimit(offset, limit);

  const url = new URL(BIRDEYE_TOKENLIST_V3);
  url.searchParams.set("sort_by", sortV3);
  url.searchParams.set("sort_type", sort_type);
  url.searchParams.set("offset", String(off));
  url.searchParams.set("limit", String(lim));
  if (min_liquidity > 0) {
    url.searchParams.set("min_liquidity", String(min_liquidity));
  }
  url.searchParams.set("ui_amount_mode", ui_amount_mode);

  try {
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          accept: "application/json",
          "x-chain": chain,
          "x-api-key": apiKey,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
      });
      if (res.status === 429 && attempt < 2) {
        const peek = await res.clone().text().catch(() => "");
        // A monthly quota will not clear in a few seconds. Retrying only spends more of it.
        if (!/compute unit|monthly/i.test(peek)) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
      }
      break;
    }
    if (!res) {
      return { ok: false, error: "Birdeye fetch failed", status: 500 };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      noteUniblockQuota(res.status, text);
      return {
        ok: false,
        error: publicTrendingError(res.status, text),
        status: res.status,
      };
    }

    const json = (await res.json()) as any;
    if (!json?.success) {
      return {
        ok: false,
        error: "Birdeye response not successful",
        status: 502,
      };
    }

    const data = json?.data ?? {};
    const tokens: any[] = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.tokens)
        ? data.tokens
        : [];

    const hasNextFromApi =
      typeof data?.hasNext === "boolean"
        ? data.hasNext
        : typeof data?.has_next === "boolean"
          ? data.has_next
          : undefined;
    const hasNext =
      typeof hasNextFromApi === "boolean"
        ? hasNextFromApi
        : tokens.length >= lim;

    const totalExact =
      typeof data?.total === "number" && Number.isFinite(data.total)
        ? data.total
        : undefined;
    const totalMeta =
      totalExact ??
      (!hasNext ? off + tokens.length : undefined);

    return {
      ok: true,
      tokens,
      meta: {
        total: totalMeta,
        updateUnixTime: data?.updateUnixTime ?? null,
        updateTime: data?.updateTime ?? null,
        hasNext,
        pageLimit: lim,
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: String(err?.message || err || "Network error"),
      status: 500,
    };
  }
}

/**
 * Short-TTL cache for the Birdeye token list (Next.js Data Cache, shared across
 * requests/instances). The list is identical for all users hitting the same
 * chain/sort/page within the window, so this turns repeat loads into instant
 * cache reads. Only successful results are cached (we throw on error so a
 * transient 429 isn't pinned for the whole TTL). apiKey is read from env inside
 * the cached fn so it never becomes part of the cache key.
 *
 * Safe to serve stale-while-revalidate because this list is discovery only:
 * which tokens exist, their ordering, volume and liquidity. Market cap and
 * price are patched from DexScreener after the table paints (`/api/trending/market`).
 */
const fetchBirdeyeTokenlistCached = unstable_cache(
  async (
    chain: string,
    limit: number,
    offset: number,
    sort_by: string,
    sort_type: "asc" | "desc",
    min_liquidity: number,
    ui_amount_mode: "raw" | "scaled"
  ): Promise<ListResult> => {
    const apiKey = process.env.UNIBLOCK_API_KEY || "";
    const r = await fetchBirdeyeTokenlistUncached({
      chain,
      limit,
      offset,
      sort_by,
      sort_type,
      min_liquidity,
      ui_amount_mode,
      apiKey,
    });
    if (!r.ok) throw new Error(`birdeye-list-uncacheable:${r.status}`);
    return r;
  },
  ["birdeye-token-list-v1"],
  { revalidate: 20, tags: ["birdeye-token-list"] } // 20s; active table poll keeps prices near live
);

async function fetchBirdeyeTokenlist(opts: {
  chain: string;
  limit: number;
  offset: number;
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
  ui_amount_mode: "raw" | "scaled";
  apiKey: string;
}): Promise<ListResult> {
  try {
    return await fetchBirdeyeTokenlistCached(
      opts.chain,
      opts.limit,
      opts.offset,
      opts.sort_by,
      opts.sort_type,
      opts.min_liquidity,
      opts.ui_amount_mode
    );
  } catch {
    // Error path: not cached — fetch directly so the caller sees the real error.
    return fetchBirdeyeTokenlistUncached(opts);
  }
}

// ------- Size of a chain's list, and where each page starts -------
/*
 * Birdeye's v3 list reports no total, and our quality filters drop rows after it, so neither "how many
 * tokens are there" nor "where does page 80 start" can be read off one response. Both come from one
 * count: for every upstream batch of 100, how many tokens pass the filters. It moves slowly, so each
 * batch's number is cached for 6 hours on its own and a chain costs at most 100 list calls per 6 hours.
 * The whole count may not fit in one request (slow or rate-limited upstream): a request stops at
 * LIST_COUNT_BUDGET_MS and the next one resumes after the batches already counted.
 */
const LIST_COUNT_TTL_S = 6 * 60 * 60;
/** Upstream calls at once; few, so the count doesn't rate-limit the lists people are looking at. */
const LIST_COUNT_CONCURRENCY = 2;
const LIST_COUNT_BUDGET_MS = 40_000;
const LIST_COUNT_CALL_TIMEOUT_MS = 10_000;
/** Waits before a failed batch is tried again. */
const LIST_COUNT_BACKOFF_MS = [1_500, 3_000, 6_000];
/** Upstream answers that mean "the list doesn't go this far", not "try again". */
const LIST_COUNT_END_STATUSES = new Set([400, 404, 416, 422]);
const LIST_COUNT_MAX_BATCHES = Math.floor(
  BIRDEYE_V3_OFFSET_LIMIT_MAX_SUM / BIRDEYE_V3_LIST_MAX
);
/** After a failed count, leave the upstream alone for a while (per instance). */
const LIST_COUNT_RETRY_MS = 30_000;

type ListCount = {
  /** Tokens that pass the filters in each upstream batch of 100, in order. */
  passed: number[];
  total: number;
  /** The upstream stops at 10,000 rows: there are more tokens than `total`. */
  capped: boolean;
};
type ListCountKey = {
  chain: string;
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
  ui_amount_mode: "raw" | "scaled";
};

let listCountRunning = 0;
const listCountQueue: (() => void)[] = [];
/** At most LIST_COUNT_CONCURRENCY upstream calls at once, also when old batches are refreshed together. */
async function inListCountSlot<T>(run: () => Promise<T>): Promise<T> {
  if (listCountRunning >= LIST_COUNT_CONCURRENCY) {
    await new Promise<void>((resolve) => listCountQueue.push(resolve)); // the slot is handed over
  } else {
    listCountRunning++;
  }
  try {
    return await run();
  } finally {
    const next = listCountQueue.shift();
    if (next) next();
    else listCountRunning--;
  }
}

const countListBatchCached = unstable_cache(
  async (
    chain: string,
    sort_by: string,
    sort_type: "asc" | "desc",
    min_liquidity: number,
    ui_amount_mode: "raw" | "scaled",
    batch: number
  ): Promise<{ passed: number; ended: boolean }> => {
    const listed = await inListCountSlot(() =>
      fetchBirdeyeTokenlistUncached({
        chain,
        limit: BIRDEYE_V3_LIST_MAX,
        offset: batch * BIRDEYE_V3_LIST_MAX,
        sort_by,
        sort_type,
        min_liquidity,
        ui_amount_mode,
        apiKey: process.env.UNIBLOCK_API_KEY || "",
        timeoutMs: LIST_COUNT_CALL_TIMEOUT_MS,
      })
    );
    if (!listed.ok) throw new Error(`list-count:${listed.status}`); // not cached
    const kept = filterValidMarketCap(
      listed.tokens.map((t) => normalizeTokenlistToken(t, chain))
    ).filter(shouldKeepTrendingToken);
    return {
      passed: dedupeByAddress(kept).length,
      ended:
        !listed.tokens.length ||
        listed.meta.hasNext === false ||
        listed.tokens.length < listed.meta.pageLimit,
    };
  },
  ["trending-list-count-v1"],
  { revalidate: LIST_COUNT_TTL_S, tags: ["trending-list-count"] }
);

/** One in-flight count per batch, so a deep page and the total count share a single upstream call. */
const countBatchInflight = new Map<string, Promise<{ passed: number; ended: boolean; cut?: boolean }>>();

/** One batch, tried again while there is time. `cut`: the upstream lists no further than this. */
async function countListBatch(
  k: ListCountKey,
  batch: number,
  deadline: number
): Promise<{ passed: number; ended: boolean; cut?: boolean }> {
  const flightKey = `${listCountKey(k)}|${batch}`;
  const existing = countBatchInflight.get(flightKey);
  if (existing) return existing;
  const run = countListBatchOnce(k, batch, deadline);
  countBatchInflight.set(flightKey, run);
  try {
    return await run;
  } finally {
    countBatchInflight.delete(flightKey);
  }
}

async function countListBatchOnce(
  k: ListCountKey,
  batch: number,
  deadline: number
): Promise<{ passed: number; ended: boolean; cut?: boolean }> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await countListBatchCached(
        k.chain,
        k.sort_by,
        k.sort_type,
        k.min_liquidity,
        k.ui_amount_mode,
        batch
      );
    } catch (e) {
      const status = Number(/^list-count:(\d+)$/.exec(e instanceof Error ? e.message : "")?.[1]);
      if (batch > 0 && LIST_COUNT_END_STATUSES.has(status)) {
        return { passed: 0, ended: true, cut: true };
      }
      // Monthly quota does not clear on a retry. Stop this page instead of calling again.
      if (status === 429) throw e;
      const wait = LIST_COUNT_BACKOFF_MS[attempt];
      if (wait === undefined || Date.now() + wait >= deadline) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** The count, or null when the time ran out (what was counted is cached: call again to go on). */
async function buildListCount(k: ListCountKey): Promise<ListCount | null> {
  const deadline = Date.now() + LIST_COUNT_BUDGET_MS;
  const passed: number[] = [];
  let ended = false;
  let capped = false;
  for (
    let start = 0;
    start < LIST_COUNT_MAX_BATCHES && !ended;
    start += LIST_COUNT_CONCURRENCY
  ) {
    if (Date.now() >= deadline) return null;
    const size = Math.min(LIST_COUNT_CONCURRENCY, LIST_COUNT_MAX_BATCHES - start);
    // settled, not all: a batch that was counted is cached even when the one beside it failed
    const rows = await Promise.allSettled(
      Array.from({ length: size }, (_, i) => countListBatch(k, start + i, deadline))
    );
    for (const r of rows) {
      if (r.status === "rejected") throw r.reason;
      passed.push(r.value.passed);
      if (r.value.ended) {
        ended = true;
        capped = r.value.cut === true;
        break;
      }
    }
  }
  return { passed, total: passed.reduce((a, b) => a + b, 0), capped: capped || !ended };
}

const listCounts = new Map<
  string,
  { value?: ListCount; at: number; running?: Promise<ListCount | null>; failedAt?: number }
>();

const listCountKey = (k: ListCountKey) =>
  [k.chain, k.sort_by, k.sort_type, k.min_liquidity, k.ui_amount_mode].join("|");

/** The count for a chain's list (null: not available now). Concurrent callers share one run. */
function getListCount(k: ListCountKey): Promise<ListCount | null> {
  const key = listCountKey(k);
  const now = Date.now();
  const hit = listCounts.get(key);
  if (hit?.value && now - hit.at < LIST_COUNT_TTL_S * 1000) return Promise.resolve(hit.value);
  if (hit?.running) return hit.running;
  if (hit?.failedAt && now - hit.failedAt < LIST_COUNT_RETRY_MS) {
    return Promise.resolve(hit.value ?? null);
  }
  const running = buildListCount(k)
    .then((value) => {
      if (value) {
        listCounts.set(key, { value, at: Date.now() });
        return value;
      }
      // out of time: the last count until the next call finishes this one
      listCounts.set(key, { value: hit?.value, at: hit?.at ?? 0 });
      return hit?.value ?? null;
    })
    .catch((e) => {
      console.warn("trending list count failed:", e instanceof Error ? e.message : e);
      listCounts.set(key, { value: hit?.value, at: hit?.at ?? 0, failedAt: Date.now() });
      return hit?.value ?? null;
    });
  listCounts.set(key, { value: hit?.value, at: hit?.at ?? 0, running });
  return running;
}

/** A finished count still in this process. Batch numbers themselves live in the data cache. */
function freshListCount(k: ListCountKey): ListCount | null {
  const hit = listCounts.get(listCountKey(k));
  if (hit?.value && Date.now() - hit.at < LIST_COUNT_TTL_S * 1000) return hit.value;
  return null;
}

type PageLocate = {
  /** Upstream list offset (a multiple of 100) whose filtered rows contain `offset`. */
  birdeyeOffset: number;
  /** Index of this page inside the filtered rows read from `birdeyeOffset` forward. */
  pageStart: number;
  /** `offset` is past the last token that passes the filters. */
  listEnded: boolean;
};

function locateInPassed(passed: number[], offset: number): PageLocate {
  let before = 0;
  for (let b = 0; b < passed.length; b++) {
    const here = passed[b] ?? 0;
    if (before + here > offset) {
      return {
        birdeyeOffset: b * BIRDEYE_V3_LIST_MAX,
        pageStart: offset - before,
        listEnded: false,
      };
    }
    before += here;
  }
  return {
    birdeyeOffset: Math.max(0, passed.length - 1) * BIRDEYE_V3_LIST_MAX,
    pageStart: Math.max(0, offset - before),
    listEnded: true,
  };
}

/**
 * Which upstream batch holds filtered `offset`. Counts batches only until that offset is covered
 * (cached counts return immediately). Does not scan the list from the top for the page itself.
 */
async function locateFilteredOffset(k: ListCountKey, offset: number): Promise<PageLocate> {
  if (offset <= 0) {
    return { birdeyeOffset: 0, pageStart: 0, listEnded: false };
  }
  const ready = freshListCount(k);
  if (ready) return locateInPassed(ready.passed, offset);

  let before = 0;
  const deadline = Date.now() + 50_000;
  for (let start = 0; start < LIST_COUNT_MAX_BATCHES; start += LIST_COUNT_CONCURRENCY) {
    if (Date.now() >= deadline) break;
    const size = Math.min(LIST_COUNT_CONCURRENCY, LIST_COUNT_MAX_BATCHES - start);
    const rows = await Promise.all(
      Array.from({ length: size }, (_, i) => countListBatch(k, start + i, deadline)),
    );
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const b = start + i;
      if (before + row.passed > offset) {
        return {
          birdeyeOffset: b * BIRDEYE_V3_LIST_MAX,
          pageStart: offset - before,
          listEnded: false,
        };
      }
      before += row.passed;
      if (row.ended) {
        return {
          birdeyeOffset: b * BIRDEYE_V3_LIST_MAX,
          pageStart: Math.max(0, offset - before),
          listEnded: true,
        };
      }
    }
  }
  return {
    birdeyeOffset: Math.floor(offset / BIRDEYE_V3_LIST_MAX) * BIRDEYE_V3_LIST_MAX,
    pageStart: offset % BIRDEYE_V3_LIST_MAX,
    listEnded: false,
  };
}

/** `{ total, capped }` of a chain's list (total null: not counted yet, ask again in `retryAfter` seconds). */
async function handleListTotal(k: ListCountKey) {
  const count = await getListCount(k);
  const failed = listCounts.get(listCountKey(k))?.failedAt !== undefined;
  const res = NextResponse.json({
    chain: k.chain,
    total: count?.total ?? null,
    capped: count?.capped ?? false,
    ...(count ? {} : { retryAfter: failed ? LIST_COUNT_RETRY_MS / 1000 : 2 }),
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function extractBirdeyeSearchTokenRows(json: any): any[] {
  const items =
    json?.data?.items ??
    json?.data?.data?.items ??
    json?.items ??
    (Array.isArray(json?.data) ? json.data : null);
  if (!Array.isArray(items)) return [];

  const out: any[] = [];
  for (const block of items) {
    if (block?.type === "token" && Array.isArray(block?.result)) {
      for (const r of block.result) {
        if (r && typeof r === "object" && r.address) out.push(r);
      }
    }
  }
  return out;
}

type BirdeyeSearchStrategy = {
  sort_by: string;
  search_by: string;
  search_mode: string;
};

function birdeyeSearchStrategies(hintSort?: string): BirdeyeSearchStrategy[] {
  const strategies: BirdeyeSearchStrategy[] = [
    ...(hintSort
      ? [{ sort_by: hintSort, search_by: "combination", search_mode: "fuzzy" }]
      : []),
    { sort_by: "volume_24h_usd", search_by: "combination", search_mode: "fuzzy" },
    { sort_by: "marketcap", search_by: "symbol", search_mode: "exact" },
    { sort_by: "volume_24h_usd", search_by: "name", search_mode: "fuzzy" },
  ];
  const seen = new Set<string>();
  return strategies.filter((s) => {
    const k = `${s.sort_by}|${s.search_by}|${s.search_mode}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function birdeyeSearchPage(opts: {
  keyword: string;
  chain: string;
  apiKey: string;
  limit: number;
  offset: number;
  strategy: BirdeyeSearchStrategy;
  verifiedOnly: boolean;
}): Promise<any[]> {
  const url = new URL(BIRDEYE_V3_SEARCH);
  url.searchParams.set("keyword", opts.keyword);
  url.searchParams.set("chain", "base");
  url.searchParams.set("target", "token");
  url.searchParams.set("search_mode", opts.strategy.search_mode);
  url.searchParams.set("search_by", opts.strategy.search_by);
  url.searchParams.set("sort_by", opts.strategy.sort_by);
  url.searchParams.set("sort_type", "desc");
  url.searchParams.set("limit", String(opts.limit));
  url.searchParams.set("offset", String(opts.offset));

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-api-key": opts.apiKey,
        "x-chain": "base",
      },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as any;
    if (json?.success === false) return [];
    return extractBirdeyeSearchTokenRows(json);
  } catch (e) {
    console.warn("Birdeye v3 search error:", e);
    return [];
  }
}

/**
 * Fetches up to `takeCount` v3/search rows starting at Birdeye `startOffset`.
 * API caps limit at 20 per request. Pins the first strategy that returns rows
 * so later pages do not re-run the 4-strategy waterfall (that was ~15s).
 */
async function fetchBirdeyeSearchWindow(opts: {
  keyword: string;
  chain: string;
  apiKey: string;
  startOffset: number;
  takeCount: number;
  sort_by?: string;
  verifiedOnly?: boolean;
  /** When set, do not try other sort/search modes. */
  strategy?: BirdeyeSearchStrategy;
}): Promise<any[]> {
  const keyword = String(opts.keyword || "").trim();
  if (!keyword || keyword.length < 2) return [];

  const takeCount = Math.max(0, Math.floor(opts.takeCount));
  if (takeCount === 0) return [];
  const out: any[] = [];
  let o = Math.max(0, Math.floor(opts.startOffset));
  const verifiedOnly = opts.verifiedOnly !== false;
  let strategy: BirdeyeSearchStrategy | null = opts.strategy ?? null;

  while (out.length < takeCount) {
    const pageLen = Math.min(20, takeCount - out.length);
    let batch: any[] = [];

    if (!strategy) {
      for (const strat of birdeyeSearchStrategies(opts.sort_by?.trim())) {
        batch = await birdeyeSearchPage({
          keyword,
          chain: opts.chain,
          apiKey: opts.apiKey,
          limit: pageLen,
          offset: o,
          strategy: strat,
          verifiedOnly,
        });
        if (batch.length) {
          strategy = strat;
          break;
        }
      }
    } else {
      batch = await birdeyeSearchPage({
        keyword,
        chain: opts.chain,
        apiKey: opts.apiKey,
        limit: pageLen,
        offset: o,
        strategy,
        verifiedOnly,
      });
    }

    if (!batch.length) break;
    for (const r of batch) {
      if (out.length >= takeCount) break;
      out.push(r);
    }
    if (batch.length < pageLen) break;
    o += batch.length;
  }
  return out;
}

/** Birdeye caps `/v3/search` at 20 rows. One page is one Uniblock round-trip (~3–7s). */
const TRENDING_SEARCH_PAGE_SIZE = 20;

/**
 * Pulls one Birdeye search page per strategy, then filters to liquidity-sane
 * rows. Market-cap sort is poisoned by fake infinite-FDV tickers; if a
 * strategy's page is entirely dropped, try the next instead of returning empty.
 *
 * Do not fetch a second 20-row page: each Uniblock search is several seconds,
 * and two sequential pages is what made search sit at ~10s+.
 */
async function collectTickerSearchPage(opts: {
  keyword: string;
  apiKey: string;
  birdeyeOffset: number;
  limit: number;
  chainFetch: string;
  normalizeRows: (rows: any[]) => any[];
  sort_by?: string;
  /** The big coin's main token when the search means one ("bitcoin" → cbBTC), fetched alongside the search. */
  mainToken?: Promise<any | null>;
}): Promise<{ items: any[]; hasMore: boolean }> {
  const want = Math.min(opts.limit, TRENDING_SEARCH_PAGE_SIZE);
  const strategies = birdeyeSearchStrategies(opts.sort_by?.trim());
  /** Only the real coins, in search order (lib/tokenSearchQuality: copies, dust and fake Bitcoins go). */
  const real = async (rows: any[]) => {
    const main = opts.mainToken ? await opts.mainToken : null;
    const merged = main ? dedupeByAddress([main, ...rows]) : rows;
    return searchOrder(realSearchTokens(merged), opts.keyword);
  };

  for (const strategy of strategies) {
    const rows = await fetchBirdeyeSearchWindow({
      keyword: opts.keyword,
      chain: opts.chainFetch,
      apiKey: opts.apiKey,
      startOffset: opts.birdeyeOffset,
      takeCount: TRENDING_SEARCH_PAGE_SIZE,
      sort_by: opts.sort_by ?? "volume_24h_usd",
      verifiedOnly: false,
      strategy,
    });
    if (!rows.length) continue;

    let normalized = opts.normalizeRows(rows);
    normalized = dedupeByAddress(normalized);
    const finalized = applyTickerSearchResultFilter(normalized);
    if (!finalized.length) continue;

    // the page is picked as before (no extra searches); then only its real coins show
    const ranked = await real(finalized);
    return {
      items: ranked.slice(0, want),
      hasMore: ranked.length > want || rows.length >= TRENDING_SEARCH_PAGE_SIZE,
    };
  }

  return { items: (await real([])).slice(0, want), hasMore: false };
}
/** A big coin's main token row (cbBTC, WETH, USDC) for 60 s, so "btc" / "eth" searches don't each fetch it. */
const mainTokenRows = new Map<string, { at: number; row: any | null }>();
async function mainTokenRow(address: string, chain: string, apiKey: string): Promise<any | null> {
  const hit = mainTokenRows.get(address);
  if (hit && Date.now() - hit.at < 60_000) return hit.row;
  const data = await fetchBirdeyeTokenOverview(address, chain, apiKey).catch(() => null);
  const row = data ? normalizeBirdeyeTokenOverview(data, chain) : null;
  mainTokenRows.set(address, { at: Date.now(), row });
  return row;
}

async function tickerSearchRowsFromBirdeyeV3Paged(
  search_query: string,
  chain: string,
  apiKey: string,
  limit: number,
  offset: number
): Promise<{ items: any[]; hasMore: boolean }> {
  // "bitcoin" doesn't match cbBTC by name: its main token is fetched next to the search (first page only)
  const major = offset === 0 ? majorForQuery(search_query) : null;
  return collectTickerSearchPage({
    keyword: search_query,
    apiKey,
    birdeyeOffset: offset,
    limit,
    chainFetch: chain,
    mainToken: major?.canonical ? mainTokenRow(major.canonical, chain, apiKey) : undefined,
    sort_by: "volume_24h_usd",
    normalizeRows: (rows) => {
      let normalized = rows.map((t) => normalizeTokenlistToken(t, chain));
      let filtered = filterValidMarketCap(normalized);
      if (!filtered.length && normalized.length) filtered = normalized;
      return filtered;
    },
  });
}
function hasUsableCreationTimestamp(ts: unknown): boolean {
  return typeof ts === "number" && Number.isFinite(ts) && ts > 946684800;
}

/**
 * Token list responses only include v24hChangePercent (volume). Real 24h price % lives on
 * token_overview — without this merge, Mcap/Price columns have no % while Vol does.
 * Also merges `createdAt` from overview when the list omits it (reduces extra creation_info calls).
 */
async function enrichTokenlistPricePercent24h(
  items: any[],
  chain: string,
  apiKey: string
): Promise<any[]> {
  if (!items.length) return items;

  // Only fetch per-token overview when the 24h price change is genuinely missing.
  // The Birdeye v3 list already returns `price_change_24h_percent` for ~every
  // token, and creation time is filled separately by the (cached) enrichWithCreation
  // path — so gating on missing creation here caused a redundant, uncached per-token
  // token_overview storm (the 429s) on every request.
  const need = items.filter(
    (n) =>
      n?.tokenAddress &&
      (n?.pricePercentChange?.["24h"] == null ||
        !Number.isFinite(n.pricePercentChange["24h"]))
  );
  if (!need.length) return items;

  const mintList: string[] = [];
  const mintSeen = new Set<string>();
  for (const n of need) {
    const raw = String(n.tokenAddress || "").trim();
    if (!raw) continue;
    const dedupeKey = addressKey(raw);
    if (!dedupeKey || mintSeen.has(dedupeKey)) continue;
    mintSeen.add(dedupeKey);
    mintList.push(addressKey(raw));
  }
  if (!mintList.length) return items;

  const limiter = createLimiter(8);
  const pairs = await Promise.all(
    mintList.map((mint) =>
      limiter(async () => {
        const data = await fetchBirdeyeTokenOverview(mint, chain, apiKey);
        return { mint, data };
      })
    )
  );

  const byAddrPrice = new Map<string, number>();
  const byAddrCreated = new Map<string, number>();
  for (const { mint, data } of pairs) {
    if (!data) continue;
    const norm = normalizeBirdeyeTokenOverview(data, chain);
    const keyFromMint = addressKey(mint);
    const keys: string[] = [];
    if (keyFromMint) keys.push(keyFromMint);
    const ret = norm?.tokenAddress;
    if (ret) {
      const k2 = addressKey(ret);
      if (k2 && k2 !== keyFromMint) keys.push(k2);
    }
    if (!keys.length) continue;

    const p24 = norm?.pricePercentChange?.["24h"];
    if (typeof p24 === "number" && Number.isFinite(p24)) {
      for (const k of keys) byAddrPrice.set(k, p24);
    }
    const ca = norm?.createdAt;
    if (hasUsableCreationTimestamp(ca)) {
      for (const k of keys) byAddrCreated.set(k, ca as number);
    }
  }

  if (!byAddrPrice.size && !byAddrCreated.size) return items;

  return items.map((row) => {
    const key = addressKey(String(row?.tokenAddress || ""));
    const p24 = key ? byAddrPrice.get(key) : undefined;
    const createdFromOv = key ? byAddrCreated.get(key) : undefined;

    let next = row;
    if (p24 != null) {
      next = {
        ...next,
        pricePercentChange: {
          ...(next.pricePercentChange || {}),
          "24h": p24,
        },
      };
    }
    if (
      createdFromOv != null &&
      !hasUsableCreationTimestamp(next?.createdAt)
    ) {
      next = { ...next, createdAt: createdFromOv };
    }
    return next;
  });
}

// ------- Birdeye Token Overview Fetcher -------
async function fetchBirdeyeTokenOverview(
  address: string,
  chain: string,
  apiKey: string
): Promise<any | null> {
  if (!address) return null;

  const url = `${BIRDEYE_TOKEN_OVERVIEW}?address=${encodeURIComponent(
    address
  )}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-chain": chain,
        "x-api-key": apiKey,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      console.warn(`Birdeye token overview failed: ${res.status}`);
      return null;
    }

    const json = await res.json();

    if (!json?.success || !json?.data) {
      console.warn("Birdeye token overview: no data");
      return null;
    }

    return json.data;
  } catch (error) {
    console.warn("Birdeye token overview error:", error);
    return null;
  }
}

/**
 * A token page link (/base/<address>) when Birdeye has no overview for the token. It answers nothing
 * for some well-traded Base tokens (DIEM, 2026-12-04: the portfolio's Trade button showed "We couldn't
 * load this token from the URL"). The name and symbol come from the chain, price and pools from
 * DexScreener. Only a token with a DEX market is returned, so the page has a chart and a price.
 */
async function tokenFromChainAndDex(address: string, chain: string): Promise<any | null> {
  if (chain !== "base") return null;
  const key = address.toLowerCase();
  try {
    const info = await getTokenInfo(key as Address);
    if (!info) return null;
    const [dex, markets] = await Promise.all([
      getDexMarketData(chain, [key]).catch(() => null),
      getMarkets([key]).catch(() => null),
    ]);
    const d = dex?.get(key);
    const m = markets?.get(key);
    const pairAddress = d?.pairAddress ?? m?.pairAddress ?? undefined;
    const usdPrice = d?.usdPrice ?? m?.priceUsd ?? undefined;
    if (!pairAddress || usdPrice == null) return null;
    return {
      chainId: chain,
      tokenAddress: info.address,
      name: info.name,
      uniqueName: null,
      symbol: info.symbol,
      decimals: info.decimals,
      logo: d?.logo ?? info.logoUrl ?? undefined,
      usdPrice,
      marketCap: d?.marketCap,
      liquidityUsd: m?.liquidityUsd ?? undefined,
      pricePercentChange: { "24h": d?.windows?.priceChange?.["24h"] ?? m?.change24hPct ?? undefined },
      volumePercentChange: { "24h": undefined },
      totalVolume: { "24h": d?.windows?.volume?.["24h"] },
      createdAt: m?.pairCreatedAt ? Math.floor(m.pairCreatedAt.getTime() / 1000) : undefined,
      // No pairAddress, as with Birdeye's answer: the token page charts a row's pool first, and DexScreener's
      // batch answer is one pool, not always the deepest (DIEM: $165k of ~$14M). The page finds the main pool.
    };
  } catch (error) {
    console.warn("Token lookup from chain + DexScreener failed:", error);
    return null;
  }
}

/**
 * Base tokens DexScreener already lists, when Birdeye's ticker search comes back empty
 * (Venice / VVV and other real Base tickers). One row per contract, deepest pool first,
 * exact ticker before a name match.
 */
async function dexTickerRows(query: string, limit: number): Promise<any[]> {
  const needle = query.trim().toLowerCase().replace(/^\$/, "");
  if (needle.length < 2) return [];
  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(needle)}`,
      { headers: { accept: "application/json" }, cache: "no-store" },
    );
    if (!res.ok) return [];
    const json = await res.json();
    const pairs = Array.isArray(json?.pairs) ? json.pairs : [];
    const best = new Map<string, any>();
    for (const p of pairs) {
      if (String(p?.chainId) !== "base") continue;
      const base = p?.baseToken;
      const addr = String(base?.address ?? "").toLowerCase();
      if (!/^0x[a-f0-9]{40}$/.test(addr)) continue;
      const symbol = String(base?.symbol ?? "").trim();
      const name = String(base?.name ?? "").trim();
      const sym = symbol.toLowerCase();
      const nm = name.toLowerCase();
      if (sym !== needle && !nm.includes(needle) && addr !== needle) continue;
      const liq = Number(p?.liquidity?.usd) || 0;
      const prev = best.get(addr);
      if (prev && (Number(prev.liquidityUsd) || 0) >= liq) continue;
      const price = Number(p?.priceUsd);
      const change = Number(p?.priceChange?.h24);
      const vol = Number(p?.volume?.h24);
      const cap = Number(p?.marketCap) || Number(p?.fdv);
      best.set(addr, {
        chainId: "base",
        tokenAddress: String(base.address),
        name: name || symbol,
        symbol,
        logo: p?.info?.imageUrl || undefined,
        usdPrice: Number.isFinite(price) && price > 0 ? price : undefined,
        marketCap: Number.isFinite(cap) && cap > 0 ? cap : undefined,
        liquidityUsd: liq > 0 ? liq : undefined,
        pricePercentChange: { "24h": Number.isFinite(change) ? change : undefined },
        totalVolume: { "24h": Number.isFinite(vol) ? vol : undefined },
      });
    }
    return [...best.values()]
      .sort((a, b) => {
        const ae = String(a.symbol).toLowerCase() === needle ? 0 : 1;
        const be = String(b.symbol).toLowerCase() === needle ? 0 : 1;
        if (ae !== be) return ae - be;
        return (Number(b.liquidityUsd) || 0) - (Number(a.liquidityUsd) || 0);
      })
      .slice(0, Math.max(1, limit));
  } catch (error) {
    console.warn("DexScreener ticker fallback failed:", error);
    return [];
  }
}

// ------- Search Handler -------
async function handleTokenSearch(opts: {
  search_query: string;
  search_type: "ticker" | "address";
  chain: string;
  apiKey: string;
  limit: number;
  offset: number;
  include_creation: boolean;
  creation_concurrency: number;
}): Promise<NextResponse> {
  const {
    search_query,
    search_type,
    chain,
    apiKey,
    limit,
    offset,
  } = opts;

  try {
    let searchResults: any[] = [];
    /** Ticker search: false when Birdeye returned a full page+1 probe (more rows exist). */
    let searchExhausted = true;

    if (search_type === "address") {
      const q = search_query.trim();
      const targetChain = chain;
      // Only Base contracts: anything else can't be found here.
      const isContract = /^0x[a-fA-F0-9]{40}$/.test(q);
      const tokenData = isContract
        ? await fetchBirdeyeTokenOverview(q, targetChain, apiKey)
        : null;
      const fallback = isContract && !tokenData ? await tokenFromChainAndDex(q, targetChain) : null;

      if (fallback) {
        searchResults = [fallback];
      } else if (!tokenData) {
        return NextResponse.json({
          items: [],
          uniqueCount: 0,
          offset,
          limit,
          chain: targetChain,
          upstreamTotal: 0,
          exhausted: true,
          searchQuery: search_query,
          searchType: search_type,
          searchResults: true,
          message: `No token found for address: ${search_query}`,
        });
      } else {
        searchResults = [normalizeBirdeyeTokenOverview(tokenData, targetChain)];
      }
    } else if (search_type === "ticker") {
      const page = await tickerSearchRowsFromBirdeyeV3Paged(
        search_query,
        chain,
        apiKey,
        limit,
        offset
      );
      searchResults = page.items;
      searchExhausted = !page.hasMore;

      if (!searchResults.length) {
        const dex = await dexTickerRows(search_query, limit);
        if (!dex.length) {
          return NextResponse.json({
            items: [],
            uniqueCount: 0,
            offset,
            limit,
            chain,
            upstreamTotal: offset,
            exhausted: true,
            searchQuery: search_query,
            searchType: search_type,
            searchResults: true,
            message: `No tokens found for: ${search_query}`,
          });
        }
        searchResults = dex;
        searchExhausted = true;
      }
    }

    const creationChain =
      searchResults[0]?.chainId != null
        ? String(searchResults[0].chainId)
        : chain;

    return NextResponse.json({
      items: searchResults,
      uniqueCount: searchResults.length,
      offset,
      limit,
      chain: search_type === "address" ? creationChain : chain,
      upstreamTotal: searchExhausted
        ? offset + searchResults.length
        : undefined,
      exhausted: searchExhausted,
      searchQuery: search_query,
      searchType: search_type,
      searchResults: true,
    });
  } catch (error) {
    console.error("Token search error:", error);
    return NextResponse.json(
      {
        error: "Search failed",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}

/**
 * Uniblock's monthly quota is a hard stop: Birdeye will not answer again until the plan resets.
 * Remember it on this server and read the Base list from GeckoTerminal instead of failing the page.
 */
let uniblockQuotaUntil = 0;

function noteUniblockQuota(status: number, raw: string) {
  if (status === 429 && /compute unit|monthly/i.test(raw)) {
    uniblockQuotaUntil = Date.now() + 15 * 60_000;
  }
}

function uniblockQuotaBlocked(): boolean {
  return Date.now() < uniblockQuotaUntil;
}

const GT_LIST = "https://api.geckoterminal.com/api/v2/networks/base/pools";
const GT_MAX_PAGES = 10;
const GT_LIST_TTL_MS = 300_000;
const gtLists = new Map<string, { at: number; tokens: any[] }>();

function geckoSort(sort_by: string, sort_type: "asc" | "desc"): string {
  const v3 = birdeyeV3SortBy(sort_by);
  if (v3 === "recent_listing_time") return "pool_created_at_desc";
  if (v3.startsWith("price_change")) {
    return sort_type === "asc"
      ? "h24_price_change_percentage_asc"
      : "h24_price_change_percentage_desc";
  }
  return sort_type === "asc" ? "h24_volume_usd_asc" : "h24_volume_usd_desc";
}

const gtRunning = new Map<string, Promise<any[]>>();

/** GeckoTerminal refuses bursts: one page at a time, one wait and retry on a 429, stop at the deadline. */
async function geckoTerminalPagesJson(sort: string): Promise<any[]> {
  const deadline = Date.now() + 25_000;
  const pageJson = async (page: number): Promise<any> => {
    const url = `${GT_LIST}?include=base_token&page=${page}&sort=${encodeURIComponent(sort)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) return await res.json();
        if (res.status !== 429 || Date.now() + 2_500 >= deadline) return null;
      } catch {
        return null;
      }
      await new Promise((r) => setTimeout(r, 2_500));
    }
    return null;
  };
  const out: any[] = [];
  for (let page = 1; page <= GT_MAX_PAGES && Date.now() < deadline; page++) {
    const json = await pageJson(page);
    out.push(json);
    if (json && Array.isArray(json.data) && json.data.length < 20) break;
  }
  return out;
}

/**
 * The Base list used while Birdeye's monthly quota is used up, so the pager and
 * "25/N tokens" still have a total past the first few pages.
 */
async function geckoTerminalTokens(opts: {
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
}): Promise<any[]> {
  const key = `${opts.sort_by}|${opts.sort_type}|${opts.min_liquidity}`;
  const hit = gtLists.get(key);
  if (hit && Date.now() - hit.at < GT_LIST_TTL_MS) return hit.tokens;
  const running = gtRunning.get(key);
  if (running) return running;
  const run = geckoTerminalTokensCached(opts.sort_by, opts.sort_type, opts.min_liquidity)
    .catch(() => [] as any[])
    .then((tokens) => {
      if (tokens.length) gtLists.set(key, { at: Date.now(), tokens });
      return tokens.length ? tokens : (hit?.tokens ?? []);
    })
    .finally(() => gtRunning.delete(key));
  gtRunning.set(key, run);
  return run;
}

/**
 * Birdeye is the normal list. While it is unavailable, CoinGecko's Base ecosystem
 * (liquidity from DexScreener) is the long list, and GeckoTerminal fills tokens
 * CoinGecko does not carry. GeckoTerminal alone is only ~3 pages.
 */
async function buildBackupBaseTokens(
  sort_by: string,
  sort_type: "asc" | "desc",
  min_liquidity: number,
): Promise<any[]> {
  const sort = geckoSort(sort_by, sort_type);
  const [cg, gt] = await Promise.all([
    coinGeckoBackupTokens(min_liquidity),
    buildGeckoTerminalTokens(sort, min_liquidity),
  ]);
  const merged = sortBackupTokens(
    mergeBackupTokens(cg, gt as BackupToken[]),
    sort_by,
    sort_type,
  );
  return merged;
}

/** Shared across server instances, so the backup list is read once per half hour, not per instance. */
const geckoTerminalTokensCached = unstable_cache(
  async (sort_by: string, sort_type: "asc" | "desc", min_liquidity: number): Promise<any[]> => {
    const tokens = await buildBackupBaseTokens(sort_by, sort_type, min_liquidity);
    if (!tokens.length) throw new Error("gt-list-empty"); // not cached
    return tokens;
  },
  ["base-backup-token-list-v2"],
  { revalidate: 1800, tags: ["gt-base-token-list"] },
);

async function buildGeckoTerminalTokens(sort: string, min_liquidity: number): Promise<any[]> {
  const tokens: any[] = [];
  const seen = new Set<string>();
  for (const json of await geckoTerminalPagesJson(sort)) {
    if (!json) continue;
    const included = new Map<string, any>();
    for (const row of json?.included ?? []) {
      if (row?.id) included.set(String(row.id), row);
    }
    const pools: any[] = Array.isArray(json?.data) ? json.data : [];
    for (const pool of pools) {
      const tok = included.get(String(pool?.relationships?.base_token?.data?.id || ""));
      const addr = tok?.attributes?.address;
      if (!addr) continue;
      const addrKey = String(addr).toLowerCase();
      if (seen.has(addrKey)) continue;
      const liq = Number(pool?.attributes?.reserve_in_usd);
      if (min_liquidity > 0 && Number.isFinite(liq) && liq < min_liquidity) continue;
      const created = Date.parse(String(pool?.attributes?.pool_created_at || ""));
      const row = normalizeTokenlistToken(
        {
          address: addr,
          name: tok.attributes?.name,
          symbol: tok.attributes?.symbol,
          decimals: tok.attributes?.decimals,
          logoURI: tok.attributes?.image_url,
          price: pool?.attributes?.base_token_price_usd,
          market_cap: pool?.attributes?.market_cap_usd || pool?.attributes?.fdv_usd,
          liquidity: pool?.attributes?.reserve_in_usd,
          volume_24h_usd: pool?.attributes?.volume_usd?.h24,
          price_change_24h_percent: pool?.attributes?.price_change_percentage?.h24,
          recent_listing_time: Number.isFinite(created) ? created : undefined,
        },
        "base",
      );
      if (!row?.tokenAddress || !shouldKeepTrendingToken(row)) continue;
      seen.add(addrKey);
      tokens.push(row);
    }
  }
  return filterValidMarketCap(tokens);
}

function trendingListJson(args: {
  items: any[];
  offset: number;
  limit: number;
  chain: string;
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
  ui_amount_mode: "raw" | "scaled";
  verified_only: boolean;
  force_full_scan: boolean;
  exhausted: boolean;
  upstreamTotal?: number;
}) {
  const res = NextResponse.json(
    {
      items: args.items,
      upstreamTotal: args.upstreamTotal,
      uniqueCount: args.items.length,
      offset: args.offset,
      limit: args.limit,
      chain: args.chain,
      min_liquidity: args.min_liquidity,
      sort_by: args.sort_by,
      sort_type: args.sort_type,
      ui_amount_mode: args.ui_amount_mode,
      verified_only: args.verified_only,
      force_full_scan: args.force_full_scan,
      exhausted: args.exhausted,
    },
    { status: 200 },
  );
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** One page of the GeckoTerminal list, or null when that source has nothing for this request. */
async function geckoTerminalPage(args: {
  offset: number;
  limit: number;
  chain: string;
  sort_by: string;
  sort_type: "asc" | "desc";
  min_liquidity: number;
  ui_amount_mode: "raw" | "scaled";
  verified_only: boolean;
  force_full_scan: boolean;
}) {
  const tokens = await geckoTerminalTokens({
    sort_by: args.sort_by,
    sort_type: args.sort_type,
    min_liquidity: args.min_liquidity,
  });
  if (!tokens.length) return null;
  return trendingListJson({
    ...args,
    items: await withNativeMarketCap(tokens.slice(args.offset, args.offset + args.limit)),
    exhausted: args.offset + args.limit >= tokens.length,
    upstreamTotal: tokens.length,
  });
}

// ------- Defaults -------
const DEFAULTS = {
  chain: "base",
  limit: 25,
  offset: 0, // filtered-offset
  sort_by: "v24hUSD",
  sort_type: "desc" as const,
  min_liquidity: 100,
  ui_amount_mode: "scaled" as const,
  include_creation: true,
  creation_concurrency: 6,
  verified_only: false,
};

// ------- POST -------
export async function POST(request: NextRequest) {
  let body: any = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  // RaptorX lists Base only. "all" (no chain chosen) means Base too.
  const asked = String(body?.chain || DEFAULTS.chain).toLowerCase();
  if (asked !== "base" && asked !== "8453" && asked !== "all") {
    return NextResponse.json(
      { error: "RaptorX lists Base tokens only." },
      { status: 400 }
    );
  }
  const chain = "base";
  const limit = toInt(body?.limit, DEFAULTS.limit, 1, 200);
  const offset = toInt(body?.offset, DEFAULTS.offset, 0);
  const sort_by = (body?.sort_by || DEFAULTS.sort_by) as string;
  const sort_type = (body?.sort_type || DEFAULTS.sort_type) as "asc" | "desc";
  const min_liquidity = toInt(body?.min_liquidity, DEFAULTS.min_liquidity, 0);
  const ui_amount_mode = (body?.ui_amount_mode || DEFAULTS.ui_amount_mode) as
    | "raw"
    | "scaled";
  const include_creation =
    typeof body?.include_creation === "boolean"
      ? body.include_creation
      : DEFAULTS.include_creation;
  const creation_concurrency = toInt(
    body?.creation_concurrency,
    DEFAULTS.creation_concurrency,
    1,
    16
  );
  const verified_only =
    typeof body?.verified_only === "boolean"
      ? body.verified_only
      : DEFAULTS.verified_only;

  // NEW: allow caller to force a full upstream scan to compute exact verified total
  const force_full_scan =
    typeof body?.force_full_scan === "boolean" ? body.force_full_scan : false;

  // NEW: Search parameters
  const search_query = body?.search_query as string | undefined;
  const search_type = body?.search_type as "ticker" | "address" | undefined;

  const apiKey = process.env.UNIBLOCK_API_KEY || "";
  if (!apiKey && body?.search_query && body?.search_type) {
    return NextResponse.json(
      { error: "Missing UNIBLOCK_API_KEY" },
      { status: 500 }
    );
  }

  // How many tokens the chain's list holds ("25/4,760 tokens")
  if (body?.count_only === true) {
    const backupTotal = async () => {
      const tokens = await geckoTerminalTokens({ sort_by, sort_type, min_liquidity });
      return tokens.length
        ? NextResponse.json({ total: tokens.length, capped: false })
        : NextResponse.json({ total: null, capped: true, retryAfter: 90 });
    };
    if (!apiKey || uniblockQuotaBlocked()) return await backupTotal();
    const counted = await handleListTotal({ chain, sort_by, sort_type, min_liquidity, ui_amount_mode });
    return uniblockQuotaBlocked() ? await backupTotal() : counted;
  }

  // Handle search functionality
  if (search_query && search_type) {
    return await handleTokenSearch({
      search_query: search_query.trim(),
      search_type,
      chain,
      apiKey,
      limit,
      offset,
      include_creation,
      creation_concurrency,
    });
  }

  // Always over-fetch: we drop dust mcaps and impersonators after Birdeye
  // (and optionally a verified-list intersection) so the page still fills.
  const needPostFilterPagination = true;
  const needVerifiedTotal = verified_only && force_full_scan;

  let upstreamTotal: number | undefined;
  const collected: any[] = [];

  const listArgs = {
    offset,
    limit,
    chain,
    sort_by,
    sort_type,
    min_liquidity,
    ui_amount_mode,
    verified_only,
    force_full_scan,
  };

  // Birdeye is refusing every list call. Read this page from GeckoTerminal instead of showing an error.
  if (uniblockQuotaBlocked() && !verified_only) {
    const fallback = await geckoTerminalPage(listArgs);
    if (fallback) return fallback;
  }

  // A deep page is read from the upstream batch that contains it. Scanning from the top
  // (dozens of list calls) is what made page 9+ stall and then fail.
  let birdeyeOffset = 0;
  /** Position of this page inside `collected` (the batches we read, not always from the first one). */
  let pageStart = offset;
  let locatedPastEnd = false;
  // The first batch (pages before offset 100) is read from the top. Deeper pages jump to their batch.
  if (!verified_only && offset >= BIRDEYE_V3_LIST_MAX) {
    try {
      const located = await locateFilteredOffset(
        { chain, sort_by, sort_type, min_liquidity, ui_amount_mode },
        offset,
      );
      birdeyeOffset = located.birdeyeOffset;
      pageStart = located.pageStart;
      locatedPastEnd = located.listEnded;
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      const status = Number(/^list-count:(\d+)$/.exec(message)?.[1]);
      if (status === 429) {
        const fallback = await geckoTerminalPage(listArgs);
        if (fallback) return fallback;
      }
      return NextResponse.json(
        { error: publicTrendingError(status || 503, message) },
        { status: 503 },
      );
    }
  }
  const targetListLen = pageStart + limit;
  // The page starts at its own batch, so a handful of batches fills it even after filters.
  const maxBatches = locatedPastEnd
    ? 0
    : needVerifiedTotal
      ? 9999
      : verified_only
        ? include_creation
          ? 40
          : Math.min(40, Math.max(2, Math.ceil(targetListLen / 50) + 1))
        : 8;
  let batches = 0;
  let exhausted = locatedPastEnd;

  while (batches < maxBatches) {
    if (!needVerifiedTotal && collected.length >= targetListLen) break;
    batches++;

    const remainingSlots = targetListLen - collected.length;
    const batchLimit =
      needPostFilterPagination
        ? BIRDEYE_V3_LIST_MAX
        : Math.min(
            BIRDEYE_V3_LIST_MAX,
            Math.max(1, remainingSlots)
          );

    const listed = await fetchBirdeyeTokenlist({
      chain,
      limit: batchLimit,
      offset: birdeyeOffset,
      sort_by,
      sort_type,
      min_liquidity,
      ui_amount_mode,
      apiKey,
    });
    if (!listed.ok) {
      // Past the first batch, "offset too far" means the list ended — return the rows we have.
      // A rate limit on a later batch does the same: the last page keeps the rows already read.
      if (
        birdeyeOffset > 0 &&
        (LIST_COUNT_END_STATUSES.has(listed.status) || collected.length > pageStart)
      ) {
        exhausted = true;
        break;
      }
      if (!verified_only) {
        const fallback = await geckoTerminalPage(listArgs);
        if (fallback) return fallback;
      }
      return NextResponse.json(
        { error: publicTrendingError(listed.status, listed.error) },
        { status: listed.status === 429 ? 503 : listed.status }
      );
    }

    upstreamTotal ??= listed.meta.total;

    const normalized = listed.tokens.map((t) =>
      normalizeTokenlistToken(t, chain)
    );

    // Drop dust mcaps and brand impersonators.
    const afterMarketCapFilter = filterValidMarketCap(normalized);
    const afterQuality = afterMarketCapFilter.filter(
      shouldKeepTrendingToken
    );

    // Optimized de-duplication using Set for O(1) lookups
    const seenAddresses = new Set(
      collected.map((x) => (x?.tokenAddress || "").toLowerCase())
    );
    for (const n of afterQuality) {
      const addr = (n?.tokenAddress || "").toLowerCase();
      if (!addr || seenAddresses.has(addr)) continue;
      seenAddresses.add(addr);
      collected.push(n);
    }

    // If we only need enough for this page (fast path), stop early
    if (!needVerifiedTotal && collected.length >= targetListLen) break;

    if (listed.meta.hasNext === false || !listed.tokens.length) {
      exhausted = true;
      break;
    }
    if (listed.tokens.length < listed.meta.pageLimit) {
      exhausted = true;
      break;
    }

    birdeyeOffset += listed.tokens.length;
    if (birdeyeOffset >= BIRDEYE_V3_OFFSET_LIMIT_MAX_SUM) {
      exhausted = true;
      break;
    }
  }

  // Slice the filtered collection for this page
  const pageItems = collected.slice(pageStart, pageStart + limit);

  const pageWithPricePct = include_creation
    ? await enrichTokenlistPricePercent24h(pageItems, chain, apiKey)
    : pageItems;

  // Optional: Creation enrichment on the page slice only
  const enriched = include_creation
    ? await enrichWithCreation(
        pageWithPricePct,
        chain,
        apiKey,
        creation_concurrency
      )
    : pageWithPricePct;

  const deduped = dedupeByAddress(enriched);
  const finalItems = (
    include_creation
      ? await applyLiveMarketData(deduped, chain, sort_by, sort_type)
      : await withNativeMarketCap(deduped)
  ).filter(shouldKeepTrendingToken);

  // Totals semantics:
  // - verifiedTotalFiltered: exact count of Birdeye + verified intersection if we exhausted upstream (or forced full scan).
  // - verifiedTotalLowerBound: when we didn't exhaust upstream, current collected length is a lower bound.
  const verifiedTotalFiltered =
    verified_only && exhausted ? collected.length : null;
  const verifiedTotalLowerBound =
    verified_only && !exhausted ? collected.length : null;

  const res = NextResponse.json(
    {
      items: finalItems,
      uniqueCount: finalItems.length,

      // pagination echo
      offset,
      limit,
      chain,

      // timing / meta echo (Birdeye page doesn't give per-page timestamps)
      updateUnixTime: undefined,
      updateTime: undefined,

      // request echo
      min_liquidity,
      sort_by,
      sort_type,
      ui_amount_mode,
      verified_only,
      force_full_scan,

      // totals
      upstreamTotal, // Birdeye's unfiltered total (for transparency)
      verifiedTotalFiltered, // Exact count when exhausted upstream
      verifiedTotalLowerBound, // Lower bound if we stopped early
      exhausted, // true if we reached end of upstream while collecting
    },
    { status: 200 }
  );
  res.headers.set("Cache-Control", "no-store");
  return res;
}
