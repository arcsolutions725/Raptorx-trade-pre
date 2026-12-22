"use client";

import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { useQuery } from "@tanstack/react-query";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import type { WhatsNewResult } from "@/components/ui/modal/WhatsNewContent";
import { majorForQuery } from "@/lib/tokenSearchQuality";

/* ---------- addresses ---------- */

export const isEvmAddress = (s: string) => /^0x[a-fA-F0-9]{40}$/.test(s);
/** Base58, 32–44 chars (Solana mints). */
export const isBase58Address = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const looksLikeAddress = (s: string) => isEvmAddress(s) || isBase58Address(s);

/** EVM addresses compare case-insensitively; Solana mints are case-sensitive. */
export const sameAddress = (a?: string | null, b?: string | null) => {
  if (!a || !b) return false;
  return isEvmAddress(a) || isEvmAddress(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
};

export const tokenKey = (t: Pick<TrendingToken, "tokenAddress" | "chainId">) =>
  `${(t.chainId || "").toLowerCase()}:${(t.tokenAddress || "").toLowerCase()}`;

/** One row per token (the list can repeat a token across pages / pools). */
export function dedupeTokens(items: TrendingToken[]): TrendingToken[] {
  const seen = new Set<string>();
  const out: TrendingToken[] = [];
  for (const t of items) {
    if (!t?.tokenAddress || !t.symbol) continue;
    const k = tokenKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

export const volume24h = (t: TrendingToken): number => {
  const v = t.totalVolume;
  return v?.["24h"] ?? v?.["12h"] ?? v?.["4h"] ?? v?.["1h"] ?? 0;
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const change24h = (t: TrendingToken): number | null => {
  const c = t.pricePercentChange?.["24h"];
  return isNum(c) ? c : null;
};

/* ---------- the screener's list API (POST /api/trending) ---------- */

/**
 * Search the screener's list API for a ticker or a contract (same request the RexScreener search
 * sends). Only rows that match what was asked come back: the exact contract for an address, else
 * tickers / names containing the text.
 */
export async function searchTrending(opts: {
  chain: string;
  query: string;
  signal?: AbortSignal;
  limit?: number;
}): Promise<TrendingToken[]> {
  const q = opts.query.trim();
  if (!q) return [];
  const type: "ticker" | "address" = looksLikeAddress(q) ? "address" : "ticker";
  const res = await fetch("/api/trending", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    signal: opts.signal,
    body: JSON.stringify({
      limit: opts.limit ?? 25,
      offset: 0,
      chain: opts.chain,
      sort_by: "v24hUSD",
      sort_type: "desc",
      min_liquidity: 100,
      ui_amount_mode: "scaled",
      verified_only: false,
      force_full_scan: false,
      search_query: q,
      search_type: type,
      include_creation: false,
      creation_concurrency: 6,
    }),
  });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const json = (await res.json().catch(() => null)) as { items?: unknown } | null;
  const items = Array.isArray(json?.items) ? (json!.items as TrendingToken[]) : [];
  const lower = q.toLowerCase();
  // "bitcoin" brings cbBTC ("Coinbase Wrapped BTC"): the big coin's main token stays (lib/tokenSearchQuality)
  const main = type === "ticker" ? (majorForQuery(q)?.canonical ?? null) : null;
  return dedupeTokens(items).filter((t) =>
    type === "address"
      ? sameAddress(t.tokenAddress, q)
      : (t.symbol || "").toLowerCase().includes(lower) ||
        (t.name || "").toLowerCase().includes(lower) ||
        (!!main && sameAddress(t.tokenAddress, main)),
  );
}

/* ---------- signed-in user (POST /api/user, as the other pages do) ---------- */

export type ExchangeUser =
  | { status: "checking"; id: null }
  | { status: "signed-out"; id: null }
  | { status: "loading"; id: null }
  | { status: "error"; id: null }
  | { status: "ready"; id: string };

export function useExchangeUser(): ExchangeUser {
  const { authenticated: privyAuth, ready, user: privyUser } = usePrivy();
  const { isAuthenticated: phantomAuth, user: phantomUser } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;
  const authId = privyUser?.id || phantomUser?.id || null;
  const [state, setState] = useState<ExchangeUser>({ status: "checking", id: null });

  useEffect(() => {
    let cancelled = false;
    if (!ready && !phantomAuth) {
      setState({ status: "checking", id: null });
      return;
    }
    if (!authenticated || !authId) {
      setState({ status: "signed-out", id: null });
      return;
    }
    setState({ status: "loading", id: null });
    (async () => {
      try {
        let email: string | undefined;
        if (phantomUser?.email) email = phantomUser.email;
        else if (privyUser) {
          const e = (privyUser as { email?: { address?: string } | string }).email;
          email = (typeof e === "object" && e?.address) || (typeof e === "string" && e) || undefined;
        }
        const res = await fetch("/api/user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(privyUser?.id ? { privyId: privyUser.id } : { phantomId: phantomUser!.id }),
            email,
          }),
        });
        const data = res.ok ? ((await res.json()) as { user?: { id?: string } }) : null;
        const id = data?.user?.id;
        if (!cancelled) setState(id ? { status: "ready", id } : { status: "error", id: null });
      } catch {
        if (!cancelled) setState({ status: "error", id: null });
      }
    })();
    return () => {
      cancelled = true;
    };
    // privyUser / phantomUser objects change identity on every Privy update; the ids are what matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, authenticated, authId, phantomAuth]);

  return state;
}

/* ---------- What's New (POST /api/whats-new, same request as the popup) ---------- */

export type WhatsNewToken = {
  address: string;
  chain: string;
  symbol: string;
  name?: string | null;
  logo?: string | null;
};

const friendlyWhatsNewError = (raw: string) =>
  /prisma|database server|TURBOPACK|pooled\.db/i.test(raw)
    ? "Couldn't load What's New right now. Please try again."
    : raw;

async function fetchWhatsNew(userId: string, t: WhatsNewToken): Promise<WhatsNewResult> {
  const res = await fetch("/api/whats-new", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-user-id": userId },
    body: JSON.stringify({
      contractAddress: t.address,
      ticker: t.symbol,
      projectName: t.name || undefined,
      chain: t.chain,
      imageUrl: t.logo || undefined,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    summary?: string;
    paragraphs?: unknown;
    tweets?: unknown;
    news?: unknown;
    metadata?: WhatsNewResult["metadata"];
  };
  if (!res.ok || !json?.ok) {
    throw new Error(friendlyWhatsNewError(json?.error || `Couldn't load What's New (HTTP ${res.status}).`));
  }
  return {
    summary: String(json.summary || ""),
    paragraphs: Array.isArray(json.paragraphs) ? (json.paragraphs as WhatsNewResult["paragraphs"]) : undefined,
    tweets: Array.isArray(json.tweets) ? (json.tweets as WhatsNewResult["tweets"]) : [],
    news: Array.isArray(json.news) ? (json.news as WhatsNewResult["news"]) : [],
    metadata: json.metadata,
  };
}

export const whatsNewQueryKey = (t: Pick<WhatsNewToken, "chain" | "address">) =>
  ["exchange-whats-new", t.chain.toLowerCase(), t.address.toLowerCase()] as const;

/**
 * The mini-report for the token in the swap's "To" field. Reads run an X search and an AI summary,
 * so a pick only loads after it has stayed selected for a moment (skimming the list costs nothing),
 * and each token's read is kept for 10 minutes.
 */
export function useExchangeWhatsNew(userId: string | null, token: WhatsNewToken | null, settleMs = 700) {
  const key = token ? whatsNewQueryKey(token).join("|") : "";
  const [armed, setArmed] = useState<string>("");
  useEffect(() => {
    if (!key) return;
    const t = window.setTimeout(() => setArmed(key), settleMs);
    return () => window.clearTimeout(t);
  }, [key, settleMs]);

  const query = useQuery({
    queryKey: token ? whatsNewQueryKey(token) : ["exchange-whats-new", "none"],
    queryFn: () => fetchWhatsNew(userId!, token!),
    enabled: !!userId && !!token?.symbol && armed === key,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return {
    result: query.data ?? null,
    // waiting for the pick to settle counts as loading (the read is on its way)
    loading: !!userId && !!token && !query.data && !query.error && (query.isFetching || armed !== key || query.isPending),
    error: query.error ? (query.error as Error).message : null,
    retry: () => void query.refetch(),
  };
}
