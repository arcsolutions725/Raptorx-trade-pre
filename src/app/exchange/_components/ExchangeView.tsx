"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { AskClawFab } from "@/components/ui/AskClawFab";
import { SwapWidget } from "@/components/swap/SwapWidget";
import { useTrendingTokens, type TrendingToken } from "@/hooks/useTrendingTokens";
import { useEthereumWalletAddress } from "@/hooks/useEthereumWalletAddress";
import { useSolanaWalletAddress } from "@/hooks/useSolanaWalletAddress";
import { normalizeSwapChain, type SwapChain } from "@/lib/swapChain";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { hrefForExchange, hrefForTokenReport } from "@/lib/appRoutes";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import type { WhatsNewActions, WhatsNewFacts } from "@/components/ui/modal/WhatsNewModal";
import { ExchangeMarkets } from "./ExchangeMarkets";
import { ExchangeWhatsNew } from "./ExchangeWhatsNew";
import {
  dedupeTokens,
  looksLikeAddress,
  sameAddress,
  searchTrending,
  tokenKey,
  useExchangeUser,
  volume24h,
  type WhatsNewToken,
} from "./exchangeData";
import "@/styles/pages/exchange.css";

type Target = { to: string | null; chain: SwapChain };

const targetOf = (to?: string | null, chain?: string | null): Target => ({
  to: to?.trim() || null,
  chain: normalizeSwapChain(chain) ?? "base",
});

/** Does this row answer `?to=` (a contract, or a ticker like the prototype's `?to=SOL`)? */
function matchesTo(t: TrendingToken, to: string): boolean {
  if (looksLikeAddress(to)) return sameAddress(t.tokenAddress, to);
  return (t.symbol || "").replace(/^\$/, "").toLowerCase() === to.replace(/^\$/, "").toLowerCase();
}

const IconSwap = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M7 7h12l-3-3M17 17H5l3 3"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * The Exchange page (design/exchange.html): page head, then Markets | Swap | What's New.
 * Picking a market sets the swap's "To" token and the What's New column (and `?to=` in the
 * address bar, so the page can be shared or reloaded on that token).
 */
export default function ExchangeView({
  initialTo = null,
  initialChain = null,
}: {
  initialTo?: string | null;
  initialChain?: string | null;
}) {
  const router = useRouter();
  const user = useExchangeUser();
  const { ethereumAddress } = useEthereumWalletAddress();
  const { solanaAddress } = useSolanaWalletAddress();
  const swapRef = useRef<HTMLElement>(null);

  const [target, setTarget] = useState<Target>(() => targetOf(initialTo, initialChain));
  /** The row the user clicked (search results aren't in the list, so keep the row itself). */
  const [picked, setPicked] = useState<TrendingToken | null>(null);

  // a link to /exchange?to=… while this page is open
  const propsKey = `${initialTo ?? ""}|${initialChain ?? ""}`;
  const lastPropsKey = useRef(propsKey);
  useEffect(() => {
    if (lastPropsKey.current === propsKey) return;
    lastPropsKey.current = propsKey;
    setTarget(targetOf(initialTo, initialChain));
    setPicked(null);
  }, [propsKey, initialTo, initialChain]);

  /* ---------- Markets: Base tokens from the screener's list, by 24h volume ---------- */
  const markets = useTrendingTokens(
    { chain: "base" },
    { initialSort: { field: "volume", dir: "desc" } },
  );
  const items = useMemo(
    () =>
      dedupeTokens(markets.data)
        .filter((t) => (t.chainId || "base").toLowerCase() === "base")
        .sort((a, b) => volume24h(b) - volume24h(a)),
    [markets.data],
  );
  const listSettled = !markets.isLoading;

  // no ?to=: the top market (design: the first token is selected). Locked in once, so the list's
  // refresh reordering by volume never swaps the token under the user.
  const topAddress = items[0]?.tokenAddress ?? null;
  useEffect(() => {
    if (!topAddress) return;
    setTarget((t) => (t.to ? t : { to: topAddress, chain: "base" }));
  }, [topAddress, target.to]);

  /* ---------- the token being bought ---------- */
  const to = target.to;
  const fromPick = to && picked && matchesTo(picked, to) ? picked : null;
  const fromList = to ? (items.find((t) => matchesTo(t, to)) ?? null) : null;

  // ?to= that isn't in the list: look it up through the same list API (its search)
  const lookup = useQuery({
    queryKey: ["exchange-token", target.chain, (to || "").toLowerCase()],
    queryFn: ({ signal }) => searchTrending({ chain: target.chain, query: to!, signal, limit: 10 }),
    enabled: !!to && !fromPick && !fromList && (target.chain !== "base" || listSettled),
    staleTime: 60_000,
    retry: false,
  });
  const fromLookup = to ? (lookup.data?.find((t) => matchesTo(t, to)) ?? null) : null;

  const selected: TrendingToken | null = to ? (fromList ?? fromPick ?? fromLookup) : null;

  // the swap: the selected row, else the contract from the link (Li.Fi resolves it itself)
  const swapTo = selected?.tokenAddress ?? (to && looksLikeAddress(to) ? to : null);
  const swapChain: SwapChain = (selected && normalizeSwapChain(selected.chainId)) || target.chain;
  const lookupDone = lookup.isSuccess || lookup.isError;
  const swapReady = to ? looksLikeAddress(to) || !!selected || lookupDone : listSettled;
  /** Still finding the token (What's New waits); false once it's known or can't be found. */
  const tokenPending = !selected && (to ? !lookupDone : !listSettled);
  const swapWallet = swapChain === "solana" ? solanaAddress : ethereumAddress;

  const pick = useCallback((t: TrendingToken) => {
    if (!t.tokenAddress) return;
    setPicked(t);
    setTarget({ to: t.tokenAddress, chain: normalizeSwapChain(t.chainId) ?? "base" });
    try {
      // same page, new token: keep the address bar shareable without a navigation
      window.history.replaceState(null, "", hrefForExchange({ to: t.tokenAddress, chain: t.chainId }));
    } catch {
      /* history blocked */
    }
    // phones and tablets: the swap sits above the list (design: scroll it into view)
    if (window.innerWidth < 1025) {
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      swapRef.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    }
  }, []);

  /* ---------- What's New for the selected token ---------- */
  const wnToken: WhatsNewToken | null = useMemo(() => {
    if (!selected?.tokenAddress || !selected.symbol) return null;
    const chain = (selected.chainId || swapChain).toLowerCase();
    return {
      address: selected.tokenAddress,
      chain,
      symbol: selected.symbol.replace(/^\$/, ""),
      name: selected.name ?? null,
      logo: selected.logo || dexScreenerTokenImageUrl(chain, selected.tokenAddress) || null,
    };
  }, [selected, swapChain]);

  const facts: WhatsNewFacts | null = selected
    ? {
        priceUsd: selected.usdPrice ?? null,
        change24h: selected.pricePercentChange?.["24h"] ?? null,
        marketCap: selected.marketCap ?? null,
        volume24h: selected.totalVolume?.["24h"] ?? null,
        liquidityUsd: selected.liquidityUsd ?? null,
        createdAt:
          typeof selected.createdAt === "number" && selected.createdAt > 0
            ? selected.createdAt > 1e12
              ? selected.createdAt
              : selected.createdAt * 1000
            : null,
        contract: selected.tokenAddress ?? null,
      }
    : null;

  const wnChain = wnToken?.chain ?? null;
  const wnAddress = wnToken?.address ?? null;
  const actions: WhatsNewActions | null = useMemo(
    () =>
      wnChain && wnAddress
        ? {
            chart: { href: hrefForScreenerToken(wnChain, wnAddress) },
            onFullReport: () => router.push(hrefForTokenReport(wnChain, wnAddress)),
          }
        : null,
    [wnChain, wnAddress, router],
  );

  return (
    <div className="rx-ex-shell relative flex h-screen w-full flex-col overflow-hidden">
      <div className="shrink-0">
        <RexHeader />
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="rx-ex" id="main" data-page="exchange">
          <div className="ex-head">
            <span className="rx-eyebrow">Rex Markets</span>
            <h1 className="ex-h1">Enter the Exchange</h1>
            <p className="ex-lede">
              Swap tokens on Base in one step. Pick a token from Markets, or search for it there.
            </p>
          </div>

          <div className="ex">
            <ExchangeMarkets
              items={items}
              loading={markets.isLoading}
              error={markets.isError}
              onRetry={() => void markets.refetch()}
              selected={selected}
              onSelect={pick}
            />

            <div className="ex-mid">
              <section
                ref={swapRef}
                className="rx-raised panel ex-swap"
                aria-labelledby="exSwapTitle"
                aria-busy={!swapReady || undefined}
              >
                <div className="panel__head">
                  <span className="ex-mark" aria-hidden="true">
                    <IconSwap />
                  </span>
                  <div className="panel__title">
                    <b id="exSwapTitle">Swap</b>
                    <span>Swap tokens instantly · powered by RaptorX</span>
                  </div>
                </div>
                <div className="panel__body">
                  {swapReady ? (
                    // one swap widget on the page: Li.Fi's widget events are a page-wide singleton
                    <SwapWidget
                      currentUserId={user.status === "ready" ? user.id : ""}
                      toTokenAddress={swapTo}
                      forceChain={swapChain}
                      walletAddress={swapWallet}
                    />
                  ) : (
                    <div className="ex-swap-skel" aria-hidden="true">
                      <span className="rx-skel ex-swap-skel__row" />
                      <span className="rx-skel ex-swap-skel__well" />
                      <span className="rx-skel ex-swap-skel__well" />
                      <span className="rx-skel ex-swap-skel__btn" />
                    </div>
                  )}
                </div>
              </section>
              <p className="rx-small ex-note">
                Quotes refresh every minute. Check the amount you receive before you confirm.
              </p>
            </div>

            <ExchangeWhatsNew
              key={wnToken ? tokenKey({ chainId: wnToken.chain, tokenAddress: wnToken.address }) : "none"}
              token={wnToken}
              tokenPending={tokenPending}
              notFound={!!to && !selected && !tokenPending}
              user={user}
              facts={facts}
              actions={actions}
            />
          </div>
        </main>
      </div>

      {/* design: the footer bar (desktop) and the tab bar (phones) stay at the bottom of the screen */}
      <div className="shrink-0">
        <Footer />
      </div>

      <AskClawFab context="exchange" />
    </div>
  );
}
