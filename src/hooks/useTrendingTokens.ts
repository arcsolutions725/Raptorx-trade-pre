/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

export type TrendingToken = {
  chainId?: string;
  tokenAddress?: string;
  name?: string;
  uniqueName?: string | null;
  symbol?: string;
  decimals?: number;
  logo?: string;
  usdPrice?: number;
  createdAt?: number;
  lastTradeUnixTime?: number;
  marketCap?: number;
  liquidityUsd?: number;
  /** DexScreener pair used for mcap/price (aligned with chart embed). */
  pairAddress?: string;
  quoteSymbol?: string;
  holders?: number;
  verified?: boolean;
  pricePercentChange?: {
    "1h"?: number;
    "4h"?: number;
    "12h"?: number;
    "24h"?: number;
  };
  /** 24h volume change % (e.g. Birdeye v24hChangePercent) — distinct from price change */
  volumePercentChange?: {
    "24h"?: number;
  };
  totalVolume?: {
    "1h"?: number;
    "4h"?: number;
    "12h"?: number;
    "24h"?: number;
  };
  transactions?: Record<string, number>;
  buyTransactions?: Record<string, number>;
  sellTransactions?: Record<string, number>;
  buyers?: Record<string, number>;
  sellers?: Record<string, number>;
  /**
   * The DexScreener pair's windows (the pair the row's mcap / price come from):
   * price change % and USD volume for 5m / 1h / 6h / 24h — the list's timeframes.
   */
  dexWindows?: {
    priceChange?: Partial<Record<"5m" | "1h" | "6h" | "24h", number>>;
    volume?: Partial<Record<"5m" | "1h" | "6h" | "24h", number>>;
  };
  /** DexScreener dex id of that pair (e.g. "aerodrome"). */
  dexId?: string;
  _rank?: number;
};

/** "change": the price change column (sorted by the list for its timeframe, lib/screenerFrames.ts). */
export type SortField = "marketCap" | "volume" | "price" | "age" | "liquidity" | "change";
export type SortDirection = "asc" | "desc" | null;

function normalizeArray(payload: unknown): TrendingToken[] {
  const p = payload as any;
  if (Array.isArray(p?.items))
    return p.items.filter((x: any) => x && typeof x === "object");
  if (Array.isArray(p?.result))
    return p.result.filter((x: any) => x && typeof x === "object");
  if (Array.isArray(payload))
    return (payload as any[]).filter((x) => x && typeof x === "object");
  return [];
}

function getVolumeValue(t: any) {
  const v = t.totalVolume;
  return v?.["24h"] ?? v?.["12h"] ?? v?.["4h"] ?? v?.["1h"] ?? 0;
}
function getAgeInSecondsStrict(t: any) {
  const raw = typeof t?.createdAt === "number" ? t.createdAt : undefined;
  if (!raw || raw <= 0) return undefined;
  // Normalise ms → s if needed
  const sec = raw > 1e12 ? Math.floor(raw / 1000) : raw;
  return Math.max(0, Math.floor(Date.now() / 1000) - sec);
}

export function sortTokens(
  tokens: any[],
  field: SortField | null,
  dir: SortDirection
) {
  if (!field || !dir) return tokens;
  return [...tokens].sort((a, b) => {
    let A = 0,
      B = 0;
    if (field === "marketCap") {
      A = a.marketCap ?? 0;
      B = b.marketCap ?? 0;
    } else if (field === "volume") {
      A = getVolumeValue(a);
      B = getVolumeValue(b);
    } else if (field === "price") {
      A = a.usdPrice ?? 0;
      B = b.usdPrice ?? 0;
    } else if (field === "age") {
      const aAge = getAgeInSecondsStrict(a);
      const bAge = getAgeInSecondsStrict(b);
      if (aAge === undefined && bAge === undefined) return 0;
      if (aAge === undefined) return 1;
      if (bAge === undefined) return -1;
      A = aAge;
      B = bAge;
    } else if (field === "liquidity") {
      A = a.liquidityUsd ?? 0;
      B = b.liquidityUsd ?? 0;
    } else if (field === "change") {
      // 24h price change; other timeframes are sorted by the list (lib/screenerFrames.ts)
      const ca = a.pricePercentChange?.["24h"];
      const cb = b.pricePercentChange?.["24h"];
      const okA = typeof ca === "number" && Number.isFinite(ca);
      const okB = typeof cb === "number" && Number.isFinite(cb);
      if (!okA && !okB) return 0;
      if (!okA) return 1;
      if (!okB) return -1;
      A = ca;
      B = cb;
    }
    return dir === "asc" ? A - B : B - A;
  });
}

/** RaptorX lists Base only. "all" means "no chain in the URL" (not a screener path). */
export type Chain = "base" | "all";

export function useTrendingTokens(
  customBody?: Partial<{
    chain: Chain;
    sort_by: string;
    sort_type: "asc" | "desc";
    min_liquidity: number;
    ui_amount_mode: "raw" | "scaled";
    verified_only: boolean;
    force_full_scan: boolean;
    search_query?: string;
    search_type?: "ticker" | "address";
  }>,
  options?: {
    enabled?: boolean;
    /** Sort the table starts with (the screener list: Volume, highest first, like the design). */
    initialSort?: { field: SortField; dir: "asc" | "desc" };
    /** Also ask how many tokens the chain's list holds (the screener list's "out of N tokens"). */
    countTotal?: boolean;
  },
) {
  const [pageSize, setPageSize] = useState(25);
  const [pageIndex, setPageIndex] = useState(1);
  const [sortField, setSortField] = useState<SortField | null>(
    options?.initialSort?.field ?? null,
  );
  const [sortDirection, setSortDirection] = useState<SortDirection>(
    options?.initialSort?.dir ?? null,
  );

  const isVerified = useMemo(() => {
    if (typeof customBody?.verified_only === "boolean") {
      return customBody.verified_only;
    }
    // DexScreener-style trending: rank by live market activity.
    return false;
  }, [customBody?.verified_only]);

  const forceFullScan = customBody?.force_full_scan ?? false;

  const offset = (pageIndex - 1) * pageSize;

  const isSearch = Boolean(customBody?.search_query);

  const query = useQuery({
    queryKey: [
      "trending",
      customBody ?? {},
      pageSize,
      pageIndex,
      sortField,
      sortDirection,
      forceFullScan,
      isVerified,
    ],
    enabled: options?.enabled !== false,
    queryFn: async () => {
      const res = await fetch("/api/trending", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          limit: pageSize,
          offset,
          chain: "base",
          sort_by: "v24hUSD",
          sort_type: "desc",
          min_liquidity: 100,
          ui_amount_mode: "scaled",
          verified_only: isVerified, // <-- driven by search presence
          force_full_scan: forceFullScan,
          ...(customBody ?? {}),
          // List first; Age and Dex mcap/price are patched after paint so the
          // table is not blocked on creation lookups or live pool RPC (~10s cold).
          include_creation: false,
          creation_concurrency: 6,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        const detail = errBody?.error || res.statusText || String(res.status);
        const raw = detail.trim();
        const friendly =
          res.status === 429 ||
          /compute unit|uniblock|statusCode"\s*:\s*429/i.test(raw) ||
          raw.startsWith("{")
            ? "The token list is busy right now. Try this page again in a moment."
            : raw.length > 180
              ? "Couldn't load this page. Try again."
              : raw;
        throw new Error(friendly);
      }
      return res.json();
    },
    // Keep the Market Overview table near live DexScreener prices — but NOT at 5s.
    // This hook is also used by the report sidebar (generatereport), so every poll
    // re-rendered that panel; at 5s it aborted an in-flight follow-up chat (the chat
    // component would unmount/remount mid-stream). 20s keeps the table's Mcap
    // visibly matching the DexScreener chart while leaving the chat undisturbed.
    staleTime: isSearch ? 30_000 : 15_000,
    // A failed page (the last one, once the list is rate-limited) must not keep asking.
    refetchInterval: (q) => (isSearch || q.state.status === "error" ? false : 20_000),
    // Don't burn requests on a hidden tab.
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });

  /* The list itself reports no total (see /api/trending `count_only`). Asked once the page is there. */
  const countChain = customBody?.chain ?? "base";
  const countQuery = useQuery({
    queryKey: ["trending-total", countChain],
    enabled:
      Boolean(options?.countTotal) &&
      options?.enabled !== false &&
      !isSearch &&
      !isVerified &&
      countChain !== "all" &&
      query.isSuccess,
    queryFn: async () => {
      const res = await fetch("/api/trending", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          count_only: true,
          chain: countChain,
          sort_by: "v24hUSD",
          sort_type: "desc",
          min_liquidity: 100,
          ui_amount_mode: "scaled",
        }),
      });
      if (!res.ok) throw new Error(`Trending total failed: ${res.statusText}`);
      return res.json() as Promise<{ total?: number | null; capped?: boolean; retryAfter?: number }>;
    },
    // until it is there: the server counts in steps (and after a rate limit waits a little)
    refetchInterval: (q) =>
      typeof q.state.data?.total === "number" ? false : Math.max(2, q.state.data?.retryAfter ?? 30) * 1000,
    staleTime: 60 * 60_000,
    gcTime: 2 * 60 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const countedTotal =
    !isSearch && !isVerified && typeof countQuery.data?.total === "number" && countQuery.data.total > 0
      ? countQuery.data.total
      : undefined;

  const rawItems = useMemo(() => normalizeArray(query.data), [query.data]);
  const upstreamTotal = (query.data as any)?.upstreamTotal as
    | number
    | undefined;
  const filteredTotal = (query.data as any)?.filteredTotal as
    | number
    | undefined;
  const verifiedTotalExact = (query.data as any)?.verifiedTotal as
    | number
    | null
    | undefined;
  const verifiedTotalLowerBound = (query.data as any)
    ?.verifiedTotalLowerBound as number | null | undefined;
  const jupVerifiedTotal = (query.data as any)?.jupVerifiedTotal as
    | number
    | undefined;
  const exhausted = Boolean((query.data as any)?.exhausted);

  const isPageLoading = query.isFetching && query.isPlaceholderData;

  const sortedData = useMemo(
    () => sortTokens(rawItems, sortField, sortDirection),
    [rawItems, sortField, sortDirection]
  );

  const itemsWithRank = useMemo(
    () =>
      sortedData.map((row, i) => ({
        ...row,
        _rank: (pageIndex - 1) * pageSize + i + 1,
      })),
    [sortedData, pageIndex, pageSize]
  );

  const total = useMemo(() => {
    if (isVerified) {
      // When verified_only is true, use verifiedTotal (exact when available, otherwise lower bound)
      return typeof verifiedTotalExact === "number"
        ? verifiedTotalExact
        : typeof filteredTotal === "number"
        ? filteredTotal
        : undefined;
    } else {
      // When verified_only is false: the counted list, else what the upstream reports (all tokens)
      return countedTotal ?? (typeof upstreamTotal === "number" ? upstreamTotal : undefined);
    }
  }, [isVerified, verifiedTotalExact, filteredTotal, upstreamTotal, countedTotal]);

  const totalPages =
    typeof total === "number" && pageSize > 0
      ? Math.max(1, Math.ceil(total / pageSize))
      : undefined;

  const hasPrev = pageIndex > 1;
  const hasNext =
    typeof total === "number"
      ? pageIndex * pageSize < total
      : itemsWithRank.length >= pageSize && !exhausted;

  const nextPage = useCallback(() => {
    if (hasNext) setPageIndex((p) => p + 1);
  }, [hasNext]);

  const prevPage = useCallback(() => {
    if (hasPrev) setPageIndex((p) => Math.max(1, p - 1));
  }, [hasPrev]);

  const setSize = useCallback((n: number) => {
    setPageSize(n);
    setPageIndex(1);
  }, []);

  const goToPage = useCallback((p: number) => {
    setPageIndex(Math.max(1, Number.isFinite(p) ? Math.floor(p) : 1));
  }, []);

  const handleSort = useCallback(
    (field: SortField) => {
      if (sortField === field) {
        if (sortDirection === "desc") setSortDirection("asc");
        else if (sortDirection === "asc") {
          setSortField(null);
          setSortDirection(null);
        } else setSortDirection("desc");
      } else {
        setSortField(field);
        setSortDirection("desc");
      }
    },
    [sortField, sortDirection]
  );

  return {
    data: itemsWithRank,

    // totals
    total,
    /** The chain has more tokens than `total` (the upstream list stops at 10,000 rows). */
    totalCapped: countedTotal != null && Boolean(countQuery.data?.capped),
    upstreamTotal,
    verifiedTotal: verifiedTotalExact ?? undefined,
    verifiedTotalLowerBound: verifiedTotalLowerBound ?? undefined,
    jupVerifiedTotal,
    totalPages,

    // query state
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
    refetch: query.refetch,
    isFetching: query.isFetching,

    // page transition indicator
    isPageLoading,

    // pagination
    pageIndex,
    pageSize,
    hasPrev,
    hasNext,
    nextPage,
    prevPage,
    setPageIndex: goToPage,
    setPageSize: setSize,

    // sorting
    sortField,
    sortDirection,
    onSort: handleSort,
  };
}
