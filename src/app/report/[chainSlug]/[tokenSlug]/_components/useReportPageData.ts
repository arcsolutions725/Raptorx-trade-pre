"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { useQuery } from "@tanstack/react-query";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import { useResolveScreenerTokenSlug } from "@/hooks/useResolveScreenerTokenSlug";
import { useReports } from "@/hooks/useReports";
import { useGenerateRexReport, type Report } from "@/hooks/useGenerateRexReport";
import { useReportGenStatus } from "@/lib/storage/reportGenStore";
import { useMarketReportStream } from "@/lib/storage/marketReportStreamStore";
import {
  dexScreenerTokenImageUrl,
  toDexChainSlug,
  type DexScreenerPair,
} from "@/lib/api/dexscreener";
import { collectProjectSocials, type ProjectSocialLinks } from "@/lib/api/projectSocials";
import type { TokenChain } from "@/lib/tokenChain";
import type { WhatsNewFacts } from "@/components/ui/modal/WhatsNewModal";
import {
  fromEpochSeconds,
  pct24h,
  pickVolume24h,
} from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";

/* ------------------------------------------------------------------ */
/* Signed-in RaptorX user                                              */
/* ------------------------------------------------------------------ */

/**
 * The signed-in user's RaptorX id (POST /api/user, the same lookup the screener sidebar does).
 * `authReady` is false until Privy knows whether someone is signed in.
 */
export function useReportPageUser() {
  const { authenticated: privyAuth, ready, user: privyUser } = usePrivy();
  const { isAuthenticated: phantomAuth, user: phantomUser } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;
  const privyId = privyUser?.id ?? null;
  const phantomId = phantomUser?.id ?? null;
  const enabled = authenticated && !!(privyId || phantomId);

  const q = useQuery({
    queryKey: ["rx-report-page-user", privyId, phantomId],
    enabled,
    queryFn: async (): Promise<string | null> => {
      const res = await fetch("/api/user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(privyId ? { privyId } : { phantomId }),
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return typeof data?.user?.id === "string" ? data.user.id : null;
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });

  return {
    authReady: ready || phantomAuth,
    authenticated,
    userId: enabled ? q.data ?? null : null,
    userLoading: enabled && q.isPending,
  };
}

/* ------------------------------------------------------------------ */
/* Token: the same sources as the token page                           */
/* ------------------------------------------------------------------ */

export type ReportPageToken = {
  /** Token row from the screener API (what the token page's bar shows), when it resolves. */
  row: TrendingToken | null;
  /** The token's DexScreener pair (links, logo, fallback numbers). */
  pair: DexScreenerPair | null;
  symbol: string | null;
  name: string | null;
  logo: string | null;
  links: ProjectSocialLinks;
  facts: WhatsNewFacts;
  loading: boolean;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

export function useReportPageToken(chain: TokenChain, address: string): ReportPageToken {
  // The screener lists Base only: a saved report on another chain has no row.
  const onBase = chain === "base";
  const { data: row = null, isPending } = useResolveScreenerTokenSlug(onBase ? "base" : "all", address);
  const rowPending = onBase && isPending;
  const dexChain = toDexChainSlug(chain) ?? chain;

  // Same request (and cache key) as the screener's report stream (RexScreenerStreamingReport).
  const { data: pair = null, isPending: pairPending } = useQuery({
    queryKey: ["dexscreener-embed-pair", dexChain, address],
    queryFn: async (): Promise<DexScreenerPair | null> => {
      const r = await fetch(
        `/api/dexscreener?contractAddress=${encodeURIComponent(address)}&chain=${encodeURIComponent(dexChain)}`,
      );
      const j = (await r.json().catch(() => ({}))) as { error?: string } & Partial<DexScreenerPair>;
      if (!r.ok || (typeof j.error === "string" && j.error)) return null;
      if (!j.pairAddress) return null;
      return j as DexScreenerPair;
    },
    enabled: Boolean(address),
    staleTime: 120_000,
    retry: 1,
  });

  return useMemo(() => {
    const pairIsToken =
      !!pair?.baseToken?.address && pair.baseToken.address.toLowerCase() === address.toLowerCase();
    const base = pairIsToken ? pair!.baseToken : null;
    const symbol = (row?.symbol || base?.symbol || "").replace(/^\$/, "").trim() || null;
    const name = (row?.name || base?.name || "").trim() || null;
    const logo =
      row?.logo || (pairIsToken ? pair?.info?.imageUrl : null) || dexScreenerTokenImageUrl(chain, address) || null;
    const createdAt = fromEpochSeconds(row?.createdAt)?.getTime() ?? num(pair?.pairCreatedAt);
    // Key facts: the token row first (the token page's bar), the DexScreener pair where the row has nothing.
    const facts: WhatsNewFacts = {
      priceUsd: num(row?.usdPrice) ?? (pairIsToken ? num(pair?.priceUsd) : null),
      change24h: pct24h(row?.pricePercentChange) ?? (pairIsToken ? num(pair?.priceChange?.h24) : null),
      marketCap: num(row?.marketCap) ?? (pairIsToken ? num(pair?.marketCap) : null),
      volume24h: num(pickVolume24h(row?.totalVolume)) ?? (pairIsToken ? num(pair?.volume?.h24) : null),
      liquidityUsd: num(row?.liquidityUsd) ?? (pairIsToken ? num(pair?.liquidity?.usd) : null),
      createdAt: createdAt && createdAt > 0 ? createdAt : null,
      contract: address,
    };
    return {
      row,
      pair: pairIsToken ? pair : null,
      symbol,
      name,
      logo,
      links: collectProjectSocials({ info: pairIsToken ? pair?.info : null }),
      facts,
      loading: rowPending && pairPending,
    };
  }, [row, pair, address, chain, rowPending, pairPending]);
}

/* ------------------------------------------------------------------ */
/* The viewer's report for this token: find it, or generate it         */
/* ------------------------------------------------------------------ */

export type ReportRow = {
  id: string;
  contractAddress?: string;
  ticker?: string;
  projectName?: string | null;
  reportType?: string;
  createdAt?: string;
  updatedAt?: string;
};

const rowTime = (r: ReportRow) => {
  const t = new Date(String(r.updatedAt ?? r.createdAt ?? "")).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Rex Pilot report for this token, the way the screener sidebar finds and makes it:
 * 1. the viewer's saved crypto reports (GET /api/reports, cached in localStorage) — newest one for this contract;
 * 2. otherwise Generate = useGenerateRexReport (POST /api/generate-report, SSE) with the sidebar's login gating;
 *    the text streams in through marketReportStreamStore and the saved report replaces it when done.
 */
export function useTokenReport({
  userId,
  address,
  chain,
  ticker,
  projectName,
}: {
  userId: string | null;
  address: string;
  chain: TokenChain;
  ticker: string | null;
  projectName: string | null;
}) {
  const { data: reports = [], refetch } = useReports(userId ?? undefined, "crypto");
  const rows = reports as ReportRow[];
  const addrN = address.trim().toLowerCase();

  const saved = useMemo(() => {
    let best: ReportRow | null = null;
    for (const r of rows) {
      if (!r?.id || !r.contractAddress) continue;
      if (r.contractAddress.trim().toLowerCase() !== addrN) continue;
      if (!best || rowTime(r) > rowTime(best)) best = r;
    }
    return best;
  }, [rows, addrN]);

  // The list comes from localStorage first; ask the server once before saying there is no report.
  const [serverChecked, setServerChecked] = useState(false);
  const checkedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || saved) return;
    if (checkedForRef.current === userId) return;
    checkedForRef.current = userId;
    setServerChecked(false);
    refetch().finally(() => setServerChecked(true));
  }, [userId, saved, refetch]);

  const { generateFromFields } = useGenerateRexReport({ userId });
  const { isGenerating, startedAt } = useReportGenStatus(address);
  const { partialText } = useMarketReportStream(address);
  const [generated, setGenerated] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  // New reports: Base tokens only
  const onBase = chain === "base";
  const canGenerate = !!userId && !!ticker && onBase;
  const generate = useCallback(async () => {
    if (!userId || !ticker || !onBase) return;
    setError(null);
    try {
      const r = await generateFromFields({
        contractAddress: address,
        ticker,
        projectName: projectName ?? undefined,
        chain: "base",
      });
      if (r) setGenerated(r);
    } catch (err) {
      const e = err as { status?: number; message?: string };
      if (e?.status === 402) setPaywall(true);
      else setError(e?.message || "The report could not be generated. Please try again.");
    }
  }, [userId, ticker, projectName, address, onBase, generateFromFields]);

  /** A report generated here that the list doesn't have an id for yet (shown from the stream result). */
  const generatedHere =
    generated && generated.contractAddress.trim().toLowerCase() === addrN && generated.content ? generated : null;

  return {
    rows,
    savedId: saved?.id ?? (generatedHere?.id || null),
    generatedHere,
    /** True once we know the viewer has no saved report for this token. */
    noReport: !!userId && !saved && !generatedHere && serverChecked,
    isGenerating,
    startedAt,
    partialText,
    canGenerate,
    generate,
    error,
    paywall,
    closePaywall: () => setPaywall(false),
  };
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

const NARROW_MQ = "(max-width: 1023px)";

function subscribeNarrow(cb: () => void) {
  const m = window.matchMedia(NARROW_MQ);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}

/** Below 1024px the reader is one column (design pages.css); the trade card moves under "In short". */
export function useNarrowReader(): boolean {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_MQ).matches,
    () => false,
  );
}
