/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useLayoutEffect,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import clsx from "clsx";
import { gtNetwork } from "@/lib/api/geckoterminal";
import {
  DEFAULT_CHART_FRAME,
  chartFrame,
  fetchFrameCandles,
  type ChartFrameId,
} from "@/lib/chartFrames";
import {
  loadSize,
  resizeKey,
  saveSize,
  startResizeDrag,
} from "@/app/rexmarkets/_components/RexMarketsReport/shared/dragResize";
import TokenTradesPanel from "../../tokenchart/TokenTradesPanel";
import { ChartFrameMenu } from "../../tokenchart/ChartFrameMenu";
import { useQuery } from "@tanstack/react-query";
import copy from "copy-to-clipboard";
import { getAccessToken, usePrivy } from "@privy-io/react-auth";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import {
  useReportGenStatus,
  reportGenStore,
} from "@/lib/storage/reportGenStore";
import ExplorerModal from "./ExplorerModal";
import { PaywallModal } from "@/components/ui/modal/PaywallModal";
import {
  WhatsNewModal,
  type WhatsNewResult,
} from "@/components/ui/modal/WhatsNewModal";
import { readWhatsNewResponse } from "@/lib/whatsNewClient";
import { GlossyReportButton } from "./GlossyReportButton";
import {
  dexScreenerTokenImageUrl,
  type DexScreenerPair,
} from "@/lib/api/dexscreener";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { hrefForTokenReport } from "@/lib/appRoutes";
import { formatUsd } from "@/utils/format";
import { usdPriceFromQuote } from "@/lib/limitOrders/math";
import {
  chainBadgeFor,
  fromEpochSeconds,
  monogramBackground,
  monogramOf,
  pct24h,
  pickVolume24h,
  shortAddress,
  timeSince,
} from "./tokenMeta";
import "@/styles/pages/token.css";

/** TradingView Lightweight Charts loads with the token page, not with the token list. */
const CandleChart = dynamic(() => import("../../tokenchart/CandleChart"), {
  ssr: false,
  loading: () => (
    <div className="rx-tk__loading" role="status">
      <span className="rx-spin text-rx-gold" aria-hidden />
      <span>Loading chart…</span>
    </div>
  ),
});

type DexscreenerViewProps = {
  token: TrendingToken;
  tokenAddress: string;
  title?: string;
  onBack: () => void;
  currentUserId: string;
  /** Lifted from TrendingTableContent so generation survives table → chart transition */
  generateFromToken: (t: TrendingToken) => Promise<unknown>;
};

/** The viewer's last chart timeframe (1s is never remembered: most coins don't trade every second). */
const FRAME_KEY = "rx-tk-frame";
/** Saved chart height above the trades (design token.js gTrades). */
const CHART_H_KEY = "tk-chart-h";

/** Small inline icons (RaptorX design sprite: i-chevr, i-copy, i-check, i-scan, i-expand, i-min). */
function Ico({ d, size = 13, w = 2 }: { d: string; size?: number; w?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth={w}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
const ICO_CHEVR = "M9 6l6 6-6 6";
const ICO_COPY = "M9 9h11v11H9zM5 15H4V4h11v1";
const ICO_CHECK = "M5 12l5 5 9-10";
const ICO_SCAN = "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6";
const ICO_EXPAND = "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7";
const ICO_MIN = "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7";

/** ▲ 7.74% / ▼ 7.74% for the stat strip (plain coloured text, like the design). */
function formatChange(pct: number): string {
  const abs = Math.abs(pct);
  const n =
    abs >= 1000
      ? Math.round(abs).toLocaleString("en-US")
      : abs.toFixed(2);
  return `${pct > 0 ? "▲" : pct < 0 ? "▼" : ""} ${n}%`.trim();
}

export default function DexscreenerView({
  token,
  tokenAddress,
  title,
  onBack,
  currentUserId,
  generateFromToken,
}: DexscreenerViewProps) {
  // Copy address
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    },
    [],
  );
  const handleCopy = () => {
    if (!tokenAddress) return;
    copy(tokenAddress);
    setCopied(true);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopied(false), 1500);
  };

  // Explorer modal state
  const [isExplorerOpen, setIsExplorerOpen] = useState(false);

  /** Chart timeframe (1s … 1M, ALL), from the list in the chart head. */
  const [frameId, setFrameId] = useState<ChartFrameId>(DEFAULT_CHART_FRAME);
  const frame = chartFrame(frameId);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(FRAME_KEY);
      if (saved) setFrameId(chartFrame(saved).id);
    } catch {
      /* storage blocked: the default */
    }
  }, []);
  const pickFrame = (id: ChartFrameId) => {
    setFrameId(id);
    try {
      if (id !== "1s") localStorage.setItem(FRAME_KEY, id);
    } catch {
      /* not remembered */
    }
  };

  const chain = "base";

  /**
   * The pair the table's Mcap was read from (/api/trending overlays it from
   * DexScreener). Embedding this exact pair is what keeps the chart's market cap
   * identical to the row's — and it saves a round-trip before the chart appears.
   */
  const rowPairAddress =
    typeof token?.pairAddress === "string" && token.pairAddress
      ? token.pairAddress
      : undefined;

  const {
    data: dexPair,
    isFetching: dexPairFetching,
    isError: dexPairError,
  } = useQuery({
    queryKey: ["dexscreener-embed-pair", chain, tokenAddress],
    queryFn: async (): Promise<DexScreenerPair | null> => {
      // Chain-scoped: without it DexScreener searches every chain and can hand back
      // a pool the row's Mcap was never read from.
      const r = await fetch(
        `/api/dexscreener?contractAddress=${encodeURIComponent(tokenAddress)}&chain=${encodeURIComponent(chain)}`
      );
      const j = (await r.json()) as { error?: string } & Partial<DexScreenerPair>;
      if (!r.ok || (typeof j.error === "string" && j.error)) return null;
      if (!j.pairAddress) return null;
      return j as DexScreenerPair;
    },
    // Only needed as a fallback for rows that arrived without a pair (e.g. a token
    // DexScreener doesn't index, or a stale cached page from before the overlay).
    enabled: Boolean(tokenAddress) && !rowPairAddress,
    staleTime: 120_000,
  });

  const awaitingDexPair =
    !rowPairAddress && dexPairFetching && !dexPairError && !dexPair;

  /**
   * The chart (design token.html): our own candles for the same pool, from GeckoTerminal's free API, else our
   * server (/api/token-candles).
   */
  const gtNet = gtNetwork(chain);
  const chartPool = rowPairAddress || dexPair?.pairAddress || undefined;
  const canChart = Boolean(gtNet && chartPool && tokenAddress);
  const candlesQuery = useQuery({
    queryKey: ["gt-candles", gtNet, chartPool, tokenAddress, frame.id],
    queryFn: ({ signal }) =>
      fetchFrameCandles(frame, gtNet as string, chartPool as string, tokenAddress, signal),
    enabled: canChart,
    staleTime: frame.refreshMs / 2,
    refetchInterval: frame.refreshMs,
    retry: 1,
  });
  const candles = candlesQuery.data;
  const isBaseFrame = frame.id === DEFAULT_CHART_FRAME;
  /** Nothing to draw at this timeframe (a coin that rarely trades at 1s, a brand-new one at 1M). */
  const frameEmpty = candlesQuery.isSuccess && (candles?.length ?? 0) < 2;
  const frameFailed = candlesQuery.isError && !candles?.length;
  const noPool = !awaitingDexPair && !canChart;
  /**
   * Only our own chart, never DexScreener's (owner, 2026-12-22). Without candles the chart's place says why;
   * a failed read keeps polling, and the chart draws as soon as candles come.
   */
  const frameNote = noPool
    ? "No chart yet: this token has no trading pool to chart."
    : frameFailed
      ? "Chart data is busy. Retrying…"
      : frameEmpty
        ? isBaseFrame
          ? "Not enough trades for candles yet."
          : `Not enough trades for ${frame.id} candles yet. Pick a longer timeframe.`
        : null;
  const chartLoading = !frameNote && (awaitingDexPair || (candles?.length ?? 0) < 2);
  const showTrades = Boolean(gtNet && chartPool);

  /**
   * Chart / trades split (design token.js gTrades): drag the line between them, arrow keys
   * (Shift = bigger steps), Home or double-click resets. Saved per viewer.
   */
  const chartSecRef = useRef<HTMLElement>(null);
  const [chartH, setChartH] = useState<number | null>(null);
  useEffect(() => {
    setChartH(loadSize(CHART_H_KEY));
  }, []);
  const chartHBounds = () => ({
    min: 220,
    max: Math.max(260, (chartRef.current?.clientHeight ?? 0) - 120),
  });
  const applyChartH = (v: number | null) => {
    if (v == null) chartRef.current?.style.removeProperty("--rx-chart-h");
    setChartH(v);
    saveSize(CHART_H_KEY, v);
  };
  const onGutterDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const main = chartRef.current;
    const sec = chartSecRef.current;
    if (!main || !sec) return;
    const start = sec.getBoundingClientRect().height;
    const { min, max } = chartHBounds();
    let next = start;
    startResizeDrag(
      e,
      "y",
      (d) => {
        next = Math.round(Math.max(min, Math.min(max, start + d)));
        main.style.setProperty("--rx-chart-h", `${next}px`);
      },
      (moved) => {
        if (moved) applyChartH(next);
      },
    );
  };
  const onGutterKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const k = resizeKey(e, "ArrowDown", "ArrowUp");
    if (k == null) return;
    e.preventDefault();
    if (k === "reset") return applyChartH(null);
    const sec = chartSecRef.current;
    if (!sec) return;
    const { min, max } = chartHBounds();
    applyChartH(Math.round(Math.max(min, Math.min(max, sec.getBoundingClientRect().height + k))));
  };

  const explorerUrl = `https://basescan.org/token/${token?.tokenAddress}`;
  const explorerName = "BaseScan";

  // Token bar: logo (DexScreener icon as fallback, then a monogram), name, quote, stats.
  const constructedLogo = dexScreenerTokenImageUrl(token?.chainId, tokenAddress);
  const [logoSrc, setLogoSrc] = useState<string | undefined>(
    token?.logo || constructedLogo,
  );
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => {
    setLogoFailed(false);
    setLogoSrc(token?.logo || constructedLogo);
  }, [token?.logo, constructedLogo]);
  const showLogo = Boolean(logoSrc) && !logoFailed;

  const chainBadge = chainBadgeFor(token?.chainId);
  const displayName = token?.name ?? token?.symbol ?? "Token";
  const displaySymbol = token?.symbol || displayName;
  /** `title` is "Name / QUOTE" (buildChartTitle); the quote is what the pair trades against. */
  const quoteSymbol =
    title && title.includes(" / ") ? title.split(" / ").pop() : undefined;
  /**
   * Desktop token page (design/token.html .tk-grid): the shell's side column sits next to the chart,
   * between the token bar and the footer. Where the chart starts and ends goes on the shell root as
   * --rx-tk-top / --rx-tk-bottom (styles/pages/screener-side.css).
   */
  const viewRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = viewRef.current;
    const chart = chartRef.current;
    const root = view?.closest<HTMLElement>(".rx-screener");
    if (!view || !chart || !root) return;
    const sync = () => {
      if (view.classList.contains("is-expanded")) return; // full-screen chart: keep the last values
      const r = chart.getBoundingClientRect();
      const rr = root.getBoundingClientRect();
      root.style.setProperty("--rx-tk-top", `${Math.round(r.top - rr.top)}px`);
      root.style.setProperty("--rx-tk-bottom", `${Math.max(0, Math.round(rr.bottom - r.bottom))}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(root);
    ro.observe(view);
    for (const el of Array.from(view.children)) ro.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
      root.style.removeProperty("--rx-tk-top");
      root.style.removeProperty("--rx-tk-bottom");
    };
  }, []);

  /** The chart's pool: its quote token and dex (market overlay, else DexScreener's own pair lookup). */
  const pairQuote = token?.quoteSymbol || dexPair?.quoteToken?.symbol || undefined;
  const priceChange24h = pct24h(token?.pricePercentChange);
  const stats: { label: string; value: string; tone?: "up" | "down" }[] = [
    { label: "Price", value: formatUsd(token?.usdPrice) },
    {
      label: "24h",
      value: priceChange24h == null ? "—" : formatChange(priceChange24h),
      tone:
        priceChange24h == null || priceChange24h === 0
          ? undefined
          : priceChange24h > 0
            ? "up"
            : "down",
    },
    { label: "Mcap", value: formatUsd(token?.marketCap) },
    { label: "Volume", value: formatUsd(pickVolume24h(token?.totalVolume)) },
    { label: "Liquidity", value: formatUsd(token?.liquidityUsd) },
    { label: "Age", value: timeSince(fromEpochSeconds(token?.createdAt)) },
  ];

  // Auth + generate (generation hook lives in TrendingTableContent)
  const { authenticated, ready, login } = usePrivy();
  const [limitMarkers, setLimitMarkers] = useState<{ price: number; label: string }[]>([]);
  useEffect(() => {
    if (!authenticated || !tokenAddress) {
      setLimitMarkers([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const token = await getAccessToken();
        if (!token) return;
        const [ordersRes, usdcPreview, wethPreview, ethPreview] = await Promise.all([
          fetch(`/api/limit-orders?token=${tokenAddress}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }),
          fetch(`/api/limit-orders/preview?token=${tokenAddress}&quote=USDC&mode=price`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }),
          fetch(`/api/limit-orders/preview?token=${tokenAddress}&quote=WETH&mode=price`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }),
          fetch(`/api/limit-orders/preview?token=${tokenAddress}&quote=ETH&mode=price`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }),
        ]);
        if (!ordersRes.ok || cancelled) return;
        const orders = (await ordersRes.json()) as { orders?: { status: string; side: string; priceGuard: string; quoteSymbol: string }[] };
        const usdc = usdcPreview.ok ? ((await usdcPreview.json()) as { snapshot?: { quoteUsd?: number | null } }) : null;
        const weth = wethPreview.ok ? ((await wethPreview.json()) as { snapshot?: { quoteUsd?: number | null } }) : null;
        const eth = ethPreview.ok ? ((await ethPreview.json()) as { snapshot?: { quoteUsd?: number | null } }) : null;
        const markers = (orders.orders ?? [])
          .filter((order) => ["OPEN", "CHECKING", "PAUSED"].includes(order.status))
          .map((order) => {
            const quoteUsd = order.quoteSymbol === "ETH"
              ? (eth?.snapshot?.quoteUsd ?? weth?.snapshot?.quoteUsd)
              : order.quoteSymbol === "WETH"
                ? weth?.snapshot?.quoteUsd
                : usdc?.snapshot?.quoteUsd;
            const usdText = order.quoteSymbol === "USDC"
              ? order.priceGuard
              : (quoteUsd ? usdPriceFromQuote(order.priceGuard, quoteUsd) : null);
            const usd = usdText ? Number(usdText) : NaN;
            return { price: usd, label: `${order.side} ${usdText ?? order.priceGuard} USDC` };
          })
          .filter((marker) => Number.isFinite(marker.price) && marker.price > 0);
        if (!cancelled) setLimitMarkers(markers);
      } catch {
        if (!cancelled) setLimitMarkers([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, tokenAddress]);

  // 🔁 Shared generation status (persists if we came from Table mid-flight)
  const { isGenerating, startedAt } = useReportGenStatus(tokenAddress);
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewLoading, setWhatsNewLoading] = useState(false);
  const [whatsNewError, setWhatsNewError] = useState<string | null>(null);
  const [whatsNewResult, setWhatsNewResult] = useState<WhatsNewResult | null>(
    null,
  );
  const whatsNewInFlightRef = useRef(false);

  useEffect(() => {
    if (isGenerating && countdown === null) {
      if (startedAt) {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        const remaining = 100 - (elapsed % 100);
        setCountdown(Math.max(1, remaining));
      } else {
        setCountdown(100);
      }
    } else if (!isGenerating && countdown !== null) {
      setCountdown(null);
      if (countdownRef.current) {
        clearInterval(countdownRef.current);
        countdownRef.current = null;
      }
    }
  }, [isGenerating, startedAt, countdown]);

  useEffect(() => {
    // Clear any existing interval first
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }

    // Start interval if countdown is set and we're generating
    if (countdown !== null && countdown > 0 && isGenerating) {
      countdownRef.current = setInterval(() => {
        setCountdown((prev) => {
          if (prev === null) return null;
          // Check store directly to avoid stale closure
          const stillGenerating = reportGenStore.getStartedAt(tokenAddress) > 0;
          if (prev <= 1) return stillGenerating ? 100 : null;
          return prev - 1;
        });
      }, 1000);
      return () => {
        if (countdownRef.current) {
          clearInterval(countdownRef.current);
          countdownRef.current = null;
        }
      };
    }
  }, [countdown, isGenerating, tokenAddress]);

  /**
   * Full-viewport chart. DexScreener's own chart/table splitter lives inside
   * their cross-origin iframe and its drag is swallowed by iOS Safari (the page
   * claims the vertical pan), so iPhone users cannot enlarge the chart at all.
   * This resizes the iframe's container from our side instead, which works the
   * same on every platform.
   */
  const [isChartExpanded, setIsChartExpanded] = useState(false);

  useEffect(() => {
    if (!isChartExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsChartExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    // Lock the page while expanded — also removes anything for iOS to bounce.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isChartExpanded]);

  const handleSignIn = async () => {
    if (!ready) return;
    await login();
  };

  const onGenerateClick = async () => {
    try {
      await generateFromToken(token);
    } catch (err: any) {
      if (err?.status === 402) {
        setShowPaywall(true);
      }
      setCountdown(null);
      if (countdownRef.current) {
        clearInterval(countdownRef.current);
        countdownRef.current = null;
      }
    }
  };

  const onWhatsNewClick = async () => {
    if (!token?.symbol) return;
    if (whatsNewInFlightRef.current) return;
    if (!currentUserId) {
      setWhatsNewOpen(true);
      setWhatsNewError("Sign in to view What's New.");
      return;
    }

    whatsNewInFlightRef.current = true;
    setWhatsNewOpen(true);
    setWhatsNewLoading(true);
    setWhatsNewError(null);
    setWhatsNewResult(null);

    try {
      const res = await fetch("/api/whats-new", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": currentUserId,
        },
          body: JSON.stringify({
          contractAddress: tokenAddress,
          ticker: token.symbol,
          projectName: token.name,
          chain: token.chainId,
          imageUrl: token.logo,
        }),
      });
      const next = await readWhatsNewResponse(res, (partial) => setWhatsNewResult(partial));
      setWhatsNewResult(next);
    } catch (err: unknown) {
      setWhatsNewError(
        err instanceof Error ? err.message : "Failed to load What's New.",
      );
    } finally {
      setWhatsNewLoading(false);
      whatsNewInFlightRef.current = false;
    }
  };

  return (
    <>
      {/* RaptorX token view (design/token.html): breadcrumbs, token bar, then the chart edge to
          edge. Full screen pins the chart panel to the viewport and drops the bar. */}
      <div ref={viewRef} className={clsx("rx-tk", isChartExpanded && "is-expanded")}>
        <nav className="rx-tk__crumbs" aria-label="Breadcrumb">
          <button type="button" onClick={onBack} title="Back to the token list">
            RexScreener
          </button>
          <Ico d={ICO_CHEVR} size={12} w={2.2} />
          <button type="button" onClick={onBack} title="Back to the token list">
            {chainBadge.label}
          </button>
          <Ico d={ICO_CHEVR} size={12} w={2.2} />
          <span aria-current="page">{displaySymbol}</span>
        </nav>

        <div className="rx-tk__bar">
          <div className="rx-tk__id">
            <span className="rx-tk__avatar">
              <span
                className="rx-avatar rx-avatar--token"
                style={{
                  background: showLogo
                    ? "var(--rx-surface-3)"
                    : monogramBackground(tokenAddress || displaySymbol),
                }}
              >
                {showLogo ? (
                  <Image
                    src={logoSrc as string}
                    alt=""
                    width={44}
                    height={44}
                    onError={() => {
                      if (logoSrc && constructedLogo && logoSrc !== constructedLogo) {
                        setLogoSrc(constructedLogo);
                        return;
                      }
                      setLogoFailed(true);
                    }}
                  />
                ) : (
                  <span aria-hidden="true">{monogramOf(displaySymbol)}</span>
                )}
              </span>
              <span className="rx-avatar__chain" title={chainBadge.label}>
                <Image src={chainBadge.src} alt={chainBadge.label} width={16} height={16} />
              </span>
            </span>
            <div className="rx-tk__title">
              <h1 title={quoteSymbol ? `${displayName} / ${quoteSymbol}` : displayName}>
                {displayName}
                {quoteSymbol ? <span> / {quoteSymbol}</span> : null}
              </h1>
              {tokenAddress ? (
                <span className="rx-tk__addr rx-num">
                  {shortAddress(tokenAddress)}
                  <button
                    type="button"
                    onClick={handleCopy}
                    className={clsx("rx-tk__copy", copied && "is-done")}
                    aria-label={
                      copied ? "Contract address copied" : `Copy address ${tokenAddress}`
                    }
                    title="Copy contract address"
                  >
                    <Ico d={copied ? ICO_CHECK : ICO_COPY} w={copied ? 2.6 : 2} />
                  </button>
                </span>
              ) : null}
            </div>
          </div>

          <dl className="rx-tk__stats">
            {stats.map((s) => (
              <div key={s.label}>
                <dt>{s.label}</dt>
                <dd className={s.tone ? `is-${s.tone}` : undefined} title={s.value}>
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="rx-tk__tools">
            {isGenerating && countdown !== null ? (
              <span
                role="status"
                aria-live="polite"
                aria-label={`Generating report, ${countdown} seconds left`}
                className="rx-btn rx-btn--report rx-btn--s pointer-events-none min-w-[112px] font-bold tabular-nums"
              >
                <span className="rx-spin size-3 border-[1.5px]" aria-hidden />
                {countdown}s
              </span>
            ) : (
              // design token.html: Full Report opens the report page in a new tab; `generate=1` makes
              // the report there when the viewer has none yet (what this button used to start here)
              <a
                href={`${hrefForTokenReport(token?.chainId, tokenAddress)}?generate=1`}
                target="_blank"
                rel="noopener"
                className="rx-btn rx-btn--report rx-btn--s font-bold hover:-translate-y-px"
                aria-label="Full Report, opens in a new tab"
                title="Full Report"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="rx-emo" src="/images/emoji/report.webp" alt="" width={16} height={16} />
                Full Report
                <svg className="rx-ext" width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
            )}
            <GlossyReportButton
              label="What's New"
              variant="whats-new"
              onClick={!authenticated ? handleSignIn : onWhatsNewClick}
              disabled={!ready || whatsNewLoading}
              loading={whatsNewLoading}
              ariaLabel={`What's New for ${token?.symbol || title || "token"}`}
            />
            <a
              href={explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rx-icon-btn rx-tk__ctl"
              aria-label={`View on ${explorerName}`}
              title={`View token on ${explorerName}`}
            >
              <Ico d={ICO_SCAN} size={14} />
            </a>
            {/* No Claw AI 5.0 button here (design token.html .tk-bar__tools): the side column next to
                the chart is always there on desktop; phones use the report / trade bar. */}
          </div>
        </div>

        {/* Chart and trades (design token.html .tk-main): the chart on top, the line under it drags to
            resize, trades / liquidity below. The DexScreener fallback (chart with its own trades)
            takes the whole column. */}
        <div
          ref={chartRef}
          className={clsx("rx-tk__main", showTrades && "has-trades")}
          style={
            chartH != null ? ({ "--rx-chart-h": `${chartH}px` } as CSSProperties) : undefined
          }
        >
        <section ref={chartSecRef} className="rx-tk__chart" aria-label="Price chart">
          <div className="rx-tk__head">
            <b>
              {displaySymbol}
              {pairQuote ? ` / ${pairQuote}` : ""}
            </b>
            {/* owner: every timeframe from 1s to ALL, in one list (no "Chart by" credit here) */}
            <ChartFrameMenu value={frame.id} onChange={pickFrame} />
            {/* `group` + `relative` anchor the tooltip; no native `title` here or
                the browser would draw its own tooltip on top of ours. */}
            <div className="group relative ml-auto shrink-0">
              <button
                type="button"
                onClick={() => setIsChartExpanded((v) => !v)}
                className="rx-icon-btn rx-tk__ctl"
                aria-label={
                  isChartExpanded ? "Exit full screen chart" : "Expand chart"
                }
                aria-pressed={isChartExpanded}
              >
                <Ico d={isChartExpanded ? ICO_MIN : ICO_EXPAND} />
              </button>

              {/* Opens downward: the button sits at the top of the panel, so an
                  upward tooltip would clip against the header's edge. */}
              <div
                role="tooltip"
                className="pointer-events-none absolute right-0 top-full z-[80] mt-2 translate-y-1 scale-95 opacity-0 transition-all duration-150 ease-out group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:scale-100 group-focus-within:opacity-100 motion-reduce:transition-none"
              >
                <div className="relative whitespace-nowrap rounded-[10px] border border-rx-line-strong bg-[#1D1C1B] px-2.5 py-1.5 text-xs font-medium text-rx-text shadow-[var(--rx-depth-3)]">
                  {isChartExpanded ? (
                    <>
                      Exit full screen
                      <span className="ml-1.5 rounded border border-rx-line-strong bg-white/[0.06] px-1 py-px font-mono text-[10px] text-rx-text-2">
                        Esc
                      </span>
                    </>
                  ) : (
                    "Full screen"
                  )}
                  {/* Arrow: a rotated square, masked to look like a notch. */}
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 right-3 h-2 w-2 rotate-45 border-l border-t border-rx-line-strong bg-[#1D1C1B]"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="rx-tk__body is-candles">
            {chartLoading ? (
              <div className="rx-tk__loading" role="status">
                <span className="rx-spin text-rx-gold" aria-hidden />
                <span>Loading chart…</span>
              </div>
            ) : frameNote ? (
              <div className="rx-tk__loading" role="status">
                <span>{frameNote}</span>
              </div>
            ) : (
              <CandleChart
                key={`${chartPool}:${frame.id}`}
                candles={candles ?? []}
                label={`${displaySymbol} price, ${frame.name} candles`}
                seconds={frame.id === "1s"}
                fit={frame.id === "ALL"}
                markers={limitMarkers}
              />
            )}
          </div>
        </section>
        {showTrades && gtNet && chartPool ? (
          <>
            <div
              className="rx-tk__gutter"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize chart and trades"
              tabIndex={0}
              onPointerDown={onGutterDown}
              onDoubleClick={() => applyChartH(null)}
              onKeyDown={onGutterKey}
            />
            <TokenTradesPanel
              network={gtNet}
              pool={chartPool}
              token={tokenAddress}
              symbol={displaySymbol}
            />
          </>
        ) : null}
        </div>
      </div>

      {/* Explorer Modal */}
      <ExplorerModal
        isOpen={isExplorerOpen}
        onClose={() => setIsExplorerOpen(false)}
        tokenAddress={tokenAddress}
        tokenName={token?.name || token?.symbol}
      />
      <PaywallModal
        open={showPaywall}
        onClose={() => setShowPaywall(false)}
        context="rexscreener"
        paymentMetadata={currentUserId ? { userId: currentUserId } : undefined}
      />
      <WhatsNewModal
        open={whatsNewOpen}
        onClose={() => {
          setWhatsNewOpen(false);
          setWhatsNewError(null);
        }}
        loading={whatsNewLoading}
        error={whatsNewError}
        result={whatsNewResult}
        imageUrl={token.logo}
        symbol={token.symbol}
        facts={{
          priceUsd: token?.usdPrice ?? null,
          change24h: priceChange24h ?? null,
          marketCap: token?.marketCap ?? null,
          volume24h: pickVolume24h(token?.totalVolume) ?? null,
          liquidityUsd: token?.liquidityUsd ?? null,
          createdAt: fromEpochSeconds(token?.createdAt)?.getTime() ?? null,
          contract: tokenAddress || token?.tokenAddress || null,
        }}
        trade={
          token.symbol && (tokenAddress || token.tokenAddress)
            ? {
                symbol: token.symbol,
                name: token.name,
                logo: token.logo,
                chain: "base",
                // This chart's token is the panel's swap target: open the panel's Exchange.
                onTrade: () => {
                  requestShellAction("exchange");
                },
              }
            : null
        }
      />
    </>
  );
}
