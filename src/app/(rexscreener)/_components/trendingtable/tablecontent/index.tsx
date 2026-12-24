/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type CSSProperties,
  type RefObject,
  type UIEvent,
} from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useTrendingTokens,
  sortTokens,
  type TrendingToken,
  type Chain,
  type SortField,
} from "@/hooks/useTrendingTokens";
import {
  useTrendingSparklines,
  trendSparklineCacheKey,
} from "@/hooks/useTrendingSparklines";
import { TableHeader } from "./TableHeader";
import { TableRow } from "./TableRow";
import DexscreenerView from "./DexscreenerView";
import { LiveCards, LiveRows } from "./LiveRows";
import { useLiveSparkSeries } from "./liveSeries";
import { useRowTicks, type LiveTicks } from "./liveTone";
import "@/styles/pages/screener-live.css";
import PageLoaderOverlay from "@/components/PageLoaderOverlay";
import { TokenSearchBar } from "@/app/(rexscreener)/_components/TokenSearchBar";
import {
  DEFAULT_SCREENER_FRAME,
  SCREENER_FRAMES,
  frameChange,
  sortRowsByFrame,
  type ScreenerFrame,
} from "@/lib/screenerFrames";
import clsx from "clsx";
import { useGenerateRexReport } from "@/hooks/useGenerateRexReport";
import { goldenRegistryKeyFromTrendingToken } from "@/lib/goldenReportRegistryMatch";
import {
  hasUsableTokenCreatedAt,
  mergeScreenerTokenAges,
} from "@/utils/tokenAge";
import {
  applyScreenerRowRichCache,
  mergeScreenerTokenMarket,
  withoutZeroMarketCap,
} from "@/utils/screenerRowMerge";
import { SCREENER_HOME_EVENT, hrefForScreenerChain, isBaseToken } from "@/lib/rexscreenerRoutes";
import {
  REX_SCREENER_REPORTS_EVENT,
  REX_SCREENER_REPORTS_PARAM,
  SCREENER_CHAIN_EYEBROW,
  requestShellAction,
  type ScreenerReportsType,
} from "@/components/ui/layout/shellActions";
import { pct24h } from "./tokenMeta";

/* ============================ Pager ============================ */

const SCREENER_PAGE_SIZES = [25, 50];

/** Up to 7 slots: first and last always, the current page with its neighbours, "…" for gaps. */
function pageSlots(cur: number, last: number): (number | "gap")[] {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1);
  if (cur <= 4) return [1, 2, 3, 4, 5, "gap", last];
  if (cur >= last - 3)
    return [1, "gap", last - 4, last - 3, last - 2, last - 1, last];
  return [1, "gap", cur - 1, cur, cur + 1, "gap", last];
}

type ScreenerPagerProps = {
  page: number;
  pageSize: number;
  /** Total rows when the API reports it; otherwise pages are open-ended (Previous / Next only). */
  total?: number;
  totalPages?: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
};

/**
 * Shared pagination (RaptorX design `.pgr`): "Show N per page" on the left, only when there are
 * more rows than the smallest option; Previous · 1 2 3 … N · Next on the right ("Page X of N" on
 * phones). Hidden when everything fits on one page.
 */
function ScreenerPager({
  page,
  pageSize,
  total,
  totalPages,
  hasPrev,
  hasNext,
  onPage,
  onSize,
}: ScreenerPagerProps) {
  const last =
    typeof totalPages === "number" && totalPages > 0 ? totalPages : null;
  const multi = hasPrev || hasNext || (last ?? 1) > 1;
  const moreThanSmallest =
    typeof total === "number" ? total > SCREENER_PAGE_SIZES[0] : multi;
  if (!multi && !moreThanSmallest) return null;
  const cur = last ? Math.min(Math.max(1, page), last) : Math.max(1, page);

  const chevron = (d: string) => (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  return (
    <nav className="rx-pgr" aria-label="RexScreener pages">
      {moreThanSmallest ? (
        <label className="rx-pgr__size">
          <span className="rx-pgr__label">Show</span>
          <span className="rx-pgr__sel">
            <select
              value={pageSize}
              onChange={(e) => onSize(Number(e.target.value))}
              aria-label="Rows per page"
            >
              {SCREENER_PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6 9l6 6 6-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="rx-pgr__label">per page</span>
        </label>
      ) : (
        <span />
      )}
      {multi ? (
        <div className="rx-pgr__nav">
          <button
            type="button"
            className="rx-btn rx-btn--secondary rx-btn--s rx-pgr__step"
            onClick={() => onPage(cur - 1)}
            disabled={!hasPrev}
          >
            {chevron("M15 6l-6 6 6 6")}
            <span>Previous</span>
          </button>
          {last ? (
            <ol className="rx-pgr__pages">
              {pageSlots(cur, last).map((n, i) =>
                n === "gap" ? (
                  <li
                    key={`gap-${i}`}
                    className="rx-pgr__gap"
                    aria-hidden="true"
                  >
                    …
                  </li>
                ) : (
                  <li key={n}>
                    <button
                      type="button"
                      className="rx-pgr__num rx-num"
                      onClick={() => onPage(n)}
                      aria-current={n === cur ? "page" : undefined}
                      aria-label={`Page ${n}${n === last ? ", last page" : ""}`}
                    >
                      {n}
                    </button>
                  </li>
                ),
              )}
            </ol>
          ) : null}
          <span
            className={clsx(
              "rx-pgr__mobile rx-num",
              !last && "rx-pgr__mobile--always",
            )}
            aria-live="polite"
          >
            Page {cur.toLocaleString("en-US")}
            {last ? ` of ${last.toLocaleString("en-US")}` : ""}
          </span>
          <button
            type="button"
            className="rx-btn rx-btn--secondary rx-btn--s rx-pgr__step"
            onClick={() => onPage(cur + 1)}
            disabled={!hasNext}
          >
            <span>Next</span>
            {chevron("M9 6l6 6-6 6")}
          </button>
        </div>
      ) : null}
    </nav>
  );
}

/**
 * The list toolbar's pages: 25 / 50 per page, the same page list as the pager at the bottom
 * (1 2 3 … N, smaller), and Previous / Next. Shown on phones too. The full pager stays at the end.
 */
function ToolbarPager({
  page,
  pageSize,
  totalPages,
  hasPrev,
  hasNext,
  busy,
  onPage,
  onSize,
}: {
  page: number;
  pageSize: number;
  totalPages?: number;
  hasPrev: boolean;
  hasNext: boolean;
  /** The next page is on its way. */
  busy: boolean;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
}) {
  const of =
    typeof totalPages === "number" ? ` of ${totalPages.toLocaleString("en-US")}` : "";
  const last = typeof totalPages === "number" && totalPages > 1 ? totalPages : null;
  const cur = last ? Math.min(Math.max(1, page), last) : page;
  return (
    <div className="flex min-w-0 items-center gap-2 max-md:w-full" role="group" aria-label="Pages">
      <div className="rx-seg rx-seg--mono shrink-0" role="group" aria-label="Tokens per page">
        {SCREENER_PAGE_SIZES.map((n) => (
          <button
            key={n}
            type="button"
            className={clsx("rx-seg__item", pageSize === n && "is-active")}
            aria-pressed={pageSize === n}
            title={`Show ${n} tokens per page`}
            onClick={() => {
              if (n !== pageSize) onSize(n);
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="rx-btn rx-btn--secondary rx-btn--s size-9 shrink-0 p-0"
        onClick={() => onPage(page - 1)}
        disabled={!hasPrev || busy}
        aria-label={`Previous page (now on page ${page.toLocaleString("en-US")}${of})`}
        title="Previous page"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {last ? (
        <ol className="rx-mini-pages">
          {pageSlots(cur, last).map((n, i) =>
            n === "gap" ? (
              <li key={`gap-${i}`} className="rx-mini-pages__gap" aria-hidden="true">
                …
              </li>
            ) : (
              <li key={n}>
                <button
                  type="button"
                  className="rx-num"
                  onClick={() => onPage(n)}
                  disabled={busy}
                  aria-current={n === cur ? "page" : undefined}
                  aria-label={`Page ${n}${n === last ? ", last page" : ""}`}
                >
                  {n}
                </button>
              </li>
            ),
          )}
        </ol>
      ) : null}
      <button
        type="button"
        className="rx-btn rx-btn--secondary rx-btn--s h-9 shrink-0"
        onClick={() => onPage(page + 1)}
        disabled={!hasNext || busy}
        aria-busy={busy || undefined}
        aria-label={`Next page (now on page ${page.toLocaleString("en-US")}${of})`}
        title={`Page ${page.toLocaleString("en-US")}${of}`}
      >
        Next
        {busy ? (
          <span className="rx-spin size-3 border-[1.5px]" aria-hidden="true" />
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </div>
  );
}

const GOLDEN_REPORTS_INFO_TEXT =
  "Golden Reports are a special category where projects with hardworking teams, strong culture, potential, and relevance are listed. Reports generated for these projects include an exclusive “Team Updates” section, where teams share the latest updates on what they’re building and the moves they’re making.";

const PUMP_REPORTS_INFO_TEXT =
  "Volatile projects with great potential backed by up-and-coming teams. Claw AI 5.0 gives real-time intel & reporting on all Pump listed tokens.";

const GOLDEN_INFO_ZONE_RIGHT_FRACTION = 0.8;

type TooltipDesktopPlacement = "above" | "right";

type TooltipPos =
  | { variant: "above"; bottom: number; left: number }
  | { variant: "right"; top: number; left: number };

/** Tooltip portaled to `body`; `open` when pointer is in the right 20% of the image button. */
function GoldenReportsTooltipPortal({
  open,
  tooltipId,
  imageButtonDesktopRef,
  imageButtonMobileRef,
  pillAlignDesktopRef,
  pillAlignMobileRef,
  infoText = GOLDEN_REPORTS_INFO_TEXT,
  desktopPlacement = "above",
}: {
  open: boolean;
  tooltipId: string;
  imageButtonDesktopRef: RefObject<HTMLButtonElement | null>;
  imageButtonMobileRef: RefObject<HTMLButtonElement | null>;
  pillAlignDesktopRef: RefObject<HTMLElement | null>;
  pillAlignMobileRef: RefObject<HTMLElement | null>;
  infoText?: string;
  /** `right` = to the right of the pill on desktop only; mobile keeps centered-above. */
  desktopPlacement?: TooltipDesktopPlacement;
}) {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [tipPos, setTipPos] = useState<TooltipPos>({
    variant: "above",
    bottom: 0,
    left: 0,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const pickVisibleImageButton = useCallback((): HTMLElement | null => {
    const d = imageButtonDesktopRef.current;
    const m = imageButtonMobileRef.current;
    const dw = d?.getBoundingClientRect().width ?? 0;
    const mw = m?.getBoundingClientRect().width ?? 0;
    if (dw > 1) return d;
    if (mw > 1) return m;
    return d ?? m;
  }, [imageButtonDesktopRef, imageButtonMobileRef]);

  const measureTip = useCallback(() => {
    const el = pickVisibleImageButton();
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();

    const desktop = pillAlignDesktopRef?.current;
    const mobile = pillAlignMobileRef?.current;
    const desktopRect = desktop?.getBoundingClientRect();
    const mobileRect = mobile?.getBoundingClientRect();
    const desktopVisible = !!desktopRect && desktopRect.width > 1;
    const mobileVisible = !!mobileRect && mobileRect.width > 1;

    let alignRect = rect;
    if (desktopVisible && desktopRect) {
      alignRect = desktopRect;
    } else if (mobileVisible && mobileRect) {
      alignRect = mobileRect;
    }

    const gap = 8;
    const pad = 12;

    if (desktopPlacement === "right" && desktopVisible && desktopRect) {
      const tipEl = tooltipRef.current;
      let left = desktopRect.right + gap;
      let top = desktopRect.top + desktopRect.height / 2;
      if (tipEl) {
        const tw = tipEl.offsetWidth;
        const th = tipEl.offsetHeight;
        if (left + tw > window.innerWidth - pad) {
          left = desktopRect.left - tw - gap;
        }
        left = Math.max(pad, Math.min(window.innerWidth - pad - tw, left));
        top = Math.max(
          pad + th / 2,
          Math.min(window.innerHeight - pad - th / 2, top),
        );
      }
      setTipPos({ variant: "right", top, left });
      return;
    }

    let left = alignRect.left + alignRect.width / 2;
    const tipEl = tooltipRef.current;
    if (tipEl) {
      const halfW = tipEl.offsetWidth / 2;
      left = Math.max(
        pad + halfW,
        Math.min(window.innerWidth - pad - halfW, left),
      );
    }
    setTipPos({
      variant: "above",
      bottom: window.innerHeight - rect.top + gap,
      left,
    });
  }, [
    pickVisibleImageButton,
    pillAlignDesktopRef,
    pillAlignMobileRef,
    desktopPlacement,
  ]);

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    measureTip();
    const id = requestAnimationFrame(() => measureTip());
    const onReposition = () => measureTip();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, mounted, measureTip]);

  const tooltipPortal =
    mounted && open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={
              tipPos.variant === "above"
                ? {
                    position: "fixed",
                    bottom: tipPos.bottom,
                    left: tipPos.left,
                    transform: "translateX(-50%)",
                    zIndex: 99999,
                  }
                : {
                    position: "fixed",
                    top: tipPos.top,
                    left: tipPos.left,
                    transform: "translateY(-50%)",
                    zIndex: 99999,
                  }
            }
            className={clsx(
              "pointer-events-none w-max max-w-[min(320px,calc(100vw-24px))]",
              "rounded-xl border border-rx-line-strong bg-[#1D1C1B] px-3.5 py-3 text-left text-[13px] leading-normal text-rx-text shadow-[var(--rx-depth-3)]",
            )}
          >
            {infoText}
          </div>,
          document.body,
        )
      : null;

  return <>{tooltipPortal}</>;
}

function setGoldenInfoOpenFromPointer(
  clientX: number,
  el: HTMLElement,
  setOpen: (v: boolean) => void,
) {
  const rect = el.getBoundingClientRect();
  const w = rect.width;
  if (w <= 0) return;
  const x = clientX - rect.left;
  setOpen(x >= w * GOLDEN_INFO_ZONE_RIGHT_FRACTION);
}

function isInGoldenInfoZone(clientX: number, el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  const w = rect.width;
  if (w <= 0) return false;
  const x = clientX - rect.left;
  return x >= w * GOLDEN_INFO_ZONE_RIGHT_FRACTION;
}

/* ============================ Toolbar pieces ============================ */

type ReportShortcutProps = {
  variant: "golden" | "pump";
  active: boolean;
  pillRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: () => void;
  describedBy?: string;
};

/**
 * Golden / Pump Reports filter toggle. The info mark sits in the right 20% of the button,
 * which is the zone the existing click / hover handlers treat as "show the explainer".
 */
function ReportShortcut({
  variant,
  active,
  pillRef,
  buttonRef,
  onPointerDown,
  onClick,
  onPointerMove,
  onPointerLeave,
  describedBy,
}: ReportShortcutProps) {
  const golden = variant === "golden";
  const label = golden ? "Golden Reports" : "Pump Reports";
  return (
    <div ref={pillRef} className="relative min-w-0">
      <button
        ref={buttonRef}
        type="button"
        onPointerDown={onPointerDown}
        onClick={onClick}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        title={`Show tokens in the ${label} program`}
        aria-pressed={active}
        aria-label={`${label} filter`}
        aria-describedby={describedBy}
        className={clsx(
          "group/sc relative isolate flex h-14 w-full min-w-0 items-center gap-1.5 rounded-[14px] border pl-2 pr-2 md:h-11 md:rounded-xl md:pl-1 md:pr-1.5 md:gap-2 text-left transition-[filter,box-shadow,border-color] duration-150 hover:brightness-[1.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rx-gold-hi md:w-auto",
          golden
            ? "border-[#8A6614] bg-[linear-gradient(180deg,#3A2A07,#1A1305)] shadow-[inset_0_1px_0_rgba(255,226,150,0.25),0_0_0_1px_rgba(255,184,0,0.08),0_8px_24px_rgba(255,170,0,0.14)]"
            : "border-[#2C8A5C] bg-[linear-gradient(180deg,#0E3322,#08190F)] shadow-[inset_0_1px_0_rgba(160,255,200,0.2),0_0_0_1px_rgba(69,227,163,0.08),0_8px_24px_rgba(69,227,163,0.12)]",
          active &&
            (golden
              ? "border-rx-gold-hi shadow-[inset_0_1px_0_rgba(255,226,150,0.25),0_0_0_2px_rgba(255,209,92,0.55),0_8px_24px_rgba(255,170,0,0.22)]"
              : "border-rx-up shadow-[inset_0_1px_0_rgba(160,255,200,0.2),0_0_0_2px_rgba(69,227,163,0.5),0_8px_24px_rgba(69,227,163,0.2)]"),
        )}
      >
        <span
          className={clsx("rx-sc-sweep", !golden && "rx-sc-sweep--pump")}
          aria-hidden="true"
        />
        <span className="-my-2 -ml-1 flex size-11 shrink-0 items-center justify-center">
          <Image
            src={golden ? "/images/ic-golden.webp" : "/images/ic-pump.webp"}
            alt=""
            width={44}
            height={44}
            className="size-11 drop-shadow-[0_4px_8px_rgba(0,0,0,0.6)] transition-transform duration-200 group-hover/sc:-translate-y-0.5 group-hover/sc:-rotate-[4deg] group-hover/sc:scale-[1.06]"
          />
        </span>
        <span
          className={clsx(
            "min-w-0 truncate text-[13px] font-semibold md:text-[13.5px]",
            golden ? "text-[#FFE29A]" : "text-[#B6F5D8]",
          )}
        >
          {label}
        </span>
        <span
          className="ml-auto hidden size-6 shrink-0 items-center justify-center rounded-lg text-rx-text-3 transition-colors group-hover/sc:text-rx-text-2 md:flex [@media(hover:none)]:hidden"
          aria-hidden="true"
        >
          <svg width="15" height="15" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M12 11v5M12 7.5v.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </span>
      </button>
    </div>
  );
}

/* ============================ Golden / Pump Reports view head ============================ */

type ReportsType = "golden" | "pump";
type ReportsLayout = "list" | "cards";

const REPORTS_LAYOUT_KEY = "rx-rp-view";

/** Golden / Pump sort: the table's fields plus "newest" (latest added to the list) and "move"
 *  (biggest 24h price move, either way). */
type ReportsSortKey = SortField | "move" | "newest";
type ReportsSort = { key: ReportsSortKey; dir: "asc" | "desc" };
/** Cards open on the day's move: gainers first, losers last. The live 24h figure keeps reordering them. */
const REPORTS_DEFAULT_SORT: ReportsSort = { key: "change", dir: "desc" };

/* 24h is the starting order. Newest uses `reportCreatedAt` (when the project joined the list, from
   src/lib/reportScreenerRows.ts). Biggest move is the size of the 24h change, either way. */
const REPORTS_SORTS: { key: ReportsSortKey; label: string }[] = [
  { key: "change", label: "24h" },
  { key: "newest", label: "Newest" },
  { key: "volume", label: "Volume" },
  { key: "move", label: "Biggest move" },
  { key: "marketCap", label: "Market cap" },
];

/** Size of the 24h price move, or null when the row has no change figure (those sort last). */
function moveSize(t: TrendingToken): number | null {
  const v = frameChange(t, "24h");
  return v == null ? null : Math.abs(v);
}

/** When the project joined the report list (ms), or null on rows without it */
function reportAddedAt(t: TrendingToken): number | null {
  const v = (t as TrendingToken & { reportCreatedAt?: unknown }).reportCreatedAt;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const NO_ROWS: TrendingToken[] = [];
type OverlayToken = TrendingToken & { livePriced?: boolean };
/** A price read on chain is kept this long when a refresh can't read it (it only has the older snapshot). */
const LIVE_PRICE_KEEP_MS = 60_000;

/**
 * One refresh that can't reach the chain must not send prices back to DexScreener's older snapshot and
 * forward again (the rows would move for it): those tokens keep their last on-chain price for a while.
 */
function keepLivePrices(
  items: OverlayToken[],
  last: Map<string, { at: number; usdPrice?: number; marketCap?: number }>,
): OverlayToken[] {
  const now = Date.now();
  return items.map((it) => {
    const key = `${it.chainId ?? ""}|${String(it.tokenAddress ?? "").toLowerCase()}`;
    if (it.livePriced) {
      last.set(key, { at: now, usdPrice: it.usdPrice, marketCap: it.marketCap });
      return it;
    }
    const kept = last.get(key);
    if (!kept || now - kept.at > LIVE_PRICE_KEEP_MS) return it;
    return { ...it, usdPrice: kept.usdPrice, marketCap: kept.marketCap };
  });
}
/** The list's prices, read on chain: the rows change places with every refresh (LiveRows). */
const PRICE_REFRESH_MS = 3_000;
/** The same on chains that aren't read (Solana, Monad, Robinhood): DexScreener publishes every ~35 s. */
const PRICE_REFRESH_SLOW_MS = 12_000;
/** Refreshes closer together than this count as one (a token joining the page asks again at once): the
 *  moves of a refresh get their time. */
const PRICE_STEP_MIN_MS = 2_000;
/** The pair's other figures (its 5m / 1h / 6h windows). */
const OVERLAY_REFRESH_MS = 20_000;
/** The trend lines take a new point this often, however often the prices refresh. */
const SPARK_POINT_MS = 20_000;
/** Golden / Pump lists while open (their server list is kept for 60 s). */
const REPORTS_LIST_REFRESH_MS = 60_000;

/** One or two reads that can't reach the chain don't slow the refreshes down. */
const LIVE_READ_KEEP_MS = 30_000;
type ListPrices = {
  /** Some of them were read on chain, now or a moment ago. */
  live: boolean;
  byAddress: Map<string, OverlayToken>;
};
type PricedRow = { usdPrice?: number; marketCap?: number; row: TrendingToken };

/**
 * The list's rows with the newest prices. A row whose figures are the same as last time stays the same
 * object (`known`), so it doesn't render again.
 */
function withListPrices(
  rows: TrendingToken[],
  prices: ListPrices | undefined,
  known: WeakMap<TrendingToken, PricedRow>,
): TrendingToken[] {
  if (!prices?.byAddress.size) return rows;
  return rows.map((row) => {
    const p = prices.byAddress.get(String(row.tokenAddress ?? "").toLowerCase());
    const usdPrice = p?.usdPrice ?? row.usdPrice;
    const marketCap = p?.marketCap ?? row.marketCap;
    if (usdPrice === row.usdPrice && marketCap === row.marketCap) return row;
    const was = known.get(row);
    if (was && was.usdPrice === usdPrice && was.marketCap === marketCap) return was.row;
    const next = { ...row, usdPrice, marketCap };
    known.set(row, { usdPrice, marketCap, row: next });
    return next;
  });
}

function textOr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s || undefined;
}

/** Golden / Pump rows with the Dex overlay's live Mcap / Price (their own figures where it has none). */
function mergeReportMarket(
  rows: TrendingToken[],
  overlay: TrendingToken[] | undefined,
): TrendingToken[] {
  if (!overlay?.length) return rows;
  const byAddr = new Map(overlay.map((o) => [String(o.tokenAddress ?? "").toLowerCase(), o]));
  return rows.map((row) => {
    const o = byAddr.get(String(row.tokenAddress ?? "").toLowerCase());
    if (!o) return row;
    return {
      ...row,
      marketCap: o.marketCap ?? row.marketCap,
      usdPrice: o.usdPrice ?? row.usdPrice,
      pairAddress: o.pairAddress ?? row.pairAddress,
      quoteSymbol: o.quoteSymbol ?? row.quoteSymbol,
      name: textOr(row.name) ?? textOr(o.name),
      symbol: textOr(row.symbol) ?? textOr(o.symbol),
      dexWindows: o.dexWindows ?? row.dexWindows,
      dexId: o.dexId ?? row.dexId,
    };
  });
}

/** Rows with their place in the view (`_rank`); a row whose place didn't change stays the same object. */
function withRanks(
  rows: TrendingToken[],
  known: WeakMap<TrendingToken, { rank: number; row: TrendingToken }>,
): TrendingToken[] {
  return rows.map((row, i) => {
    const was = known.get(row);
    if (was && was.rank === i + 1) return was.row;
    const next = { ...row, _rank: i + 1 };
    known.set(row, { rank: i + 1, row: next });
    return next;
  });
}

/**
 * The prices of a page of tokens (GET /api/trending/prices): the list's, or a Golden / Pump view's. Read on chain
 * every PRICE_REFRESH_MS; while the chain can't be read, less often.
 */
function useListPrices(
  chain: string,
  addresses: string,
  enabled: boolean,
  lastLivePricesRef: { current: Map<string, { at: number; usdPrice?: number; marketCap?: number }> },
) {
  const lastLiveReadRef = useRef({ chain, at: 0 });
  return useQuery({
    queryKey: ["trending-live-prices", chain, addresses],
    queryFn: async (): Promise<ListPrices> => {
      const res = await fetch(
        `/api/trending/prices?chain=${encodeURIComponent(chain)}&a=${encodeURIComponent(addresses)}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(`List prices failed: ${res.status}`);
      const json = (await res.json()) as {
        items?: { a: string; p?: number; m?: number; l?: 1 }[];
      };
      const items = keepLivePrices(
        (json.items ?? []).map((it) => ({
          tokenAddress: it.a,
          chainId: chain,
          usdPrice: it.p,
          marketCap: it.m,
          livePriced: it.l === 1,
        })) as OverlayToken[],
        lastLivePricesRef.current,
      );
      const read = lastLiveReadRef.current;
      if (json.items?.some((it) => it.l === 1)) {
        lastLiveReadRef.current = { chain, at: Date.now() };
      }
      return {
        live:
          lastLiveReadRef.current !== read ||
          (read.chain === chain && Date.now() - read.at < LIVE_READ_KEEP_MS),
        byAddress: new Map(items.map((it) => [String(it.tokenAddress).toLowerCase(), it])),
      };
    },
    enabled,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === chain ? prev : undefined),
    structuralSharing: false,
    retry: false,
    staleTime: PRICE_REFRESH_MS - 1_000,
    // (the chain can't be read right now: no need to ask that often)
    refetchInterval: (q) => (q.state.data?.live ? PRICE_REFRESH_MS : PRICE_REFRESH_SLOW_MS),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

/* The live list's row identity and price (LiveRows). */
const liveRowKey = (t: TrendingToken, i: number) => t.tokenAddress ?? `${t.symbol ?? "row"}-${i}`;
const liveRowPrice = (t: TrendingToken) => t.usdPrice;

function sortReportRows(rows: TrendingToken[], sort: ReportsSort): TrendingToken[] {
  if (sort.key !== "move" && sort.key !== "newest" && sort.key !== "change") {
    return sortTokens(rows, sort.key, sort.dir) as TrendingToken[];
  }
  // Same 24h figure the card prints, including the DexScreener window when the list has none.
  const metric =
    sort.key === "move"
      ? moveSize
      : sort.key === "newest"
        ? reportAddedAt
        : (t: TrendingToken) => frameChange(t, "24h") ?? null;
  return [...rows].sort((a, b) => {
    const A = metric(a);
    const B = metric(b);
    if (A == null && B == null) return 0;
    if (A == null) return 1;
    if (B == null) return -1;
    return sort.dir === "asc" ? A - B : B - A;
  });
}

/** In-view report filter: ticker or name contains the text, or a pasted contract address matches. */
function normalizeReportsQuery(raw: string): string {
  return raw.trim().replace(/^\$/, "").trim().toLowerCase();
}
function reportMatches(t: TrendingToken, q: string): boolean {
  if (!q) return true;
  if ((t.symbol ?? "").toLowerCase().includes(q)) return true;
  if ((t.name ?? "").toLowerCase().includes(q)) return true;
  const addr = (t.tokenAddress ?? "").toLowerCase();
  // Addresses: whole or a long fragment, so a short ticker doesn't match random hex.
  return addr.length > 0 && (addr === q || (q.length >= 6 && addr.includes(q)));
}

function HeadIco({ d, size = 14 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
const ICO_DOC = "M6 3h9l4 4v14H6zM9 12h7M9 16h5";
const ICO_TREND = "M3 17l6-6 4 4 8-8M15 7h6v6";
const ICO_LIST = "M4 7h16M4 12h16M4 17h10";
const ICO_GRID = "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z";

/**
 * Head of the Golden / Pump Reports view (design/reports.html): report type tabs with counts, the
 * program blurb, then List / Cards, the count and the sort. Tabs switch the existing Golden / Pump
 * filters; sort drives the same sort state as the table header.
 */
function ReportsViewHead({
  type,
  goldenCount,
  pumpCount,
  onSelectType,
  layout,
  onLayout,
  countLabel,
  sort,
  onSort,
  panelId,
}: {
  type: ReportsType;
  goldenCount: number | null;
  pumpCount: number | null;
  onSelectType: (t: ReportsType) => void;
  layout: ReportsLayout;
  onLayout: (l: ReportsLayout) => void;
  countLabel: string | null;
  sort: ReportsSort;
  onSort: (key: ReportsSortKey) => void;
  panelId: string;
}) {
  const [introOpen, setIntroOpen] = useState(true);
  const tabs: { key: ReportsType; label: string; icon: string; count: number | null }[] = [
    { key: "golden", label: "Golden Reports", icon: ICO_DOC, count: goldenCount },
    { key: "pump", label: "Pump Reports", icon: ICO_TREND, count: pumpCount },
  ];
  const onTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: ReportsType = type === "golden" ? "pump" : "golden";
    onSelectType(next);
    const btn = e.currentTarget.querySelector<HTMLButtonElement>(
      `[data-rp-type="${next}"]`,
    );
    btn?.focus();
  };
  return (
    <div className="rx-rp-head">
      <div
        className="rx-tabs rx-rp-tabs"
        role="tablist"
        aria-label="Report type"
        onKeyDown={onTabKey}
      >
        {tabs.map((t) => {
          const on = t.key === type;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`${panelId}-tab-${t.key}`}
              data-rp-type={t.key}
              aria-selected={on}
              aria-controls={panelId}
              tabIndex={on ? 0 : -1}
              className={clsx("rx-tab", on && "is-active")}
              onClick={() => onSelectType(t.key)}
            >
              <span className={clsx("rx-rp-tabs__ico", `is-${t.key}`)}>
                <HeadIco d={t.icon} />
              </span>
              {t.label}
              {t.count != null ? (
                <span
                  className={clsx(
                    "rx-badge rx-num",
                    t.key === "golden" ? "rx-badge--gold" : "rx-badge--neutral",
                  )}
                >
                  {t.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className={clsx("rx-raised rx-rp-intro", `is-${type}`, !introOpen && "is-min")}>
        <span className="rx-rp-intro__ico" aria-hidden="true">
          <HeadIco d={type === "golden" ? ICO_DOC : ICO_TREND} size={17} />
        </span>
        {introOpen ? (
          <p>{type === "golden" ? GOLDEN_REPORTS_INFO_TEXT : PUMP_REPORTS_INFO_TEXT}</p>
        ) : (
          <p className="rx-rp-intro__label">
            {type === "golden" ? "Golden Reports" : "Pump Reports"}
          </p>
        )}
        <button
          type="button"
          className="rx-rp-intro__toggle"
          aria-expanded={introOpen}
          aria-label={introOpen ? "Minimize this description" : "Show this description"}
          onClick={() => setIntroOpen((open) => !open)}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d={introOpen ? "M6 14l6-6 6 6" : "M6 10l6 6 6-6"}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      <div className="rx-rp-tools">
        <div className="rx-seg rx-rp-views" role="group" aria-label="Layout">
          {(
            [
              { key: "list", label: "List", icon: ICO_LIST },
              { key: "cards", label: "Cards", icon: ICO_GRID },
            ] as const
          ).map((v) => (
            <button
              key={v.key}
              type="button"
              data-rp-view={v.key}
              className={clsx("rx-seg__item", layout === v.key && "is-active")}
              aria-pressed={layout === v.key}
              aria-label={v.key === "list" ? "Screener list" : "Cards"}
              onClick={() => onLayout(v.key)}
            >
              <HeadIco d={v.icon} size={15} />
              <span>{v.label}</span>
            </button>
          ))}
        </div>
        <div className="rx-rp-tools__right">
          {countLabel ? (
            <span className="rx-rp-count rx-num" aria-live="polite">
              {countLabel}
            </span>
          ) : null}
          <div className="rx-seg rx-rp-sort" role="group" aria-label="Sort">
            {REPORTS_SORTS.map((s) => {
              const active = sort.key === s.key;
              const asc = active && sort.dir === "asc";
              return (
                <button
                  key={s.key}
                  type="button"
                  className={clsx("rx-seg__item", active && "is-active")}
                  aria-pressed={active}
                  title={
                    active
                      ? `Sorted by ${s.label}, ${asc ? "smallest" : "largest"} first. Click to reverse`
                      : `Sort by ${s.label}`
                  }
                  aria-label={`Sort by ${s.label}${
                    active ? (asc ? ", smallest first" : ", largest first") : ""
                  }`}
                  onClick={() => onSort(s.key)}
                >
                  {s.label}
                  {active ? (
                    <HeadIco
                      d={asc ? "M8 14l4-4 4 4" : "M8 10l4 4 4-4"}
                      size={12}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Page head of the Golden / Pump Reports view (design/reports.html): breadcrumb, eyebrow and the
 * report type as H1. Sits where the Header's "Market overview" head is; screener.css hides that one
 * while this is mounted. Keeps the Header head's Claw AI 5.0 button (Rex Pilot) on the right.
 */
function ReportsPageHead({
  type,
  listHref,
  onBackToList,
}: {
  type: ReportsType;
  listHref: string;
  onBackToList: () => void;
}) {
  return (
    <div className="rx-page-head rx-rp-pagehead">
      <div className="rx-page-head__title">
        <nav className="rx-rp-crumbs" aria-label="Breadcrumb">
          <a
            href={listHref}
            onClick={(e) => {
              // Same page underneath: just leave the Reports view (new-tab clicks keep the link).
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onBackToList();
            }}
          >
            RexScreener
          </a>
          <HeadIco d="M9 6l6 6-6 6" size={12} />
          <span aria-current="page">AI reports</span>
        </nav>
        <span className="rx-eyebrow">RexScreener · All chains</span>
        <h1>{type === "golden" ? "Golden Reports" : "Pump Reports"}</h1>
      </div>
    </div>
  );
}

/**
 * The list's page head (design/screener.html .page-head): inside the list's scroll area so it scrolls
 * away with the toolbar. Replaces the Header's head (screener.css hides that one while this is mounted).
 */
function ScreenerPageHead({ chain }: { chain: string }) {
  return (
    <div className="rx-page-head rx-list-pagehead">
      <div className="rx-page-head__title">
        <span className="rx-eyebrow">
          RexScreener · {SCREENER_CHAIN_EYEBROW[chain] ?? "All chains"}
        </span>
        <h1>Market overview</h1>
        <p>Live tokens, read in real time by Claw AI 5.0.</p>
      </div>
    </div>
  );
}

/** Timeframe (design/screener.html #frames): the change and volume columns follow it. */
function TimeframeSeg({
  value,
  onChange,
}: {
  value: ScreenerFrame;
  onChange: (frame: ScreenerFrame) => void;
}) {
  return (
    <div className="rx-seg rx-seg--mono shrink-0" role="group" aria-label="Timeframe">
      {SCREENER_FRAMES.map((f) => (
        <button
          key={f}
          type="button"
          className={clsx("rx-seg__item", value === f && "is-active")}
          aria-pressed={value === f}
          onClick={() => onChange(f)}
        >
          {f}
        </button>
      ))}
    </div>
  );
}

/** Golden / Pump: the search filtered every report out (design/reports.html #rpEmpty). */
function ReportsNoMatch({ onClear }: { onClear: () => void }) {
  return (
    <div className="rx-raised rx-rp-empty">
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M20 20l-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <b>No reports match</b>
      <p>Try another name or ticker, or paste the token&apos;s contract address.</p>
      <button
        type="button"
        className="rx-btn rx-btn--secondary rx-btn--s"
        onClick={onClear}
      >
        Clear search
      </button>
    </div>
  );
}

function TableEmptyState({
  title,
  body,
  children,
}: {
  title: string;
  body?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 px-4 py-12 text-center">
      <div className="font-display text-[17px] font-bold text-rx-text [font-stretch:112%]">
        {title}
      </div>
      {body ? (
        <div className="max-w-[320px] text-[13px] text-rx-text-2">{body}</div>
      ) : null}
      {children}
    </div>
  );
}

/* ============================ Main Component ============================ */

interface TrendingTableContentProps {
  onReportGenerated?: (report: any, token?: TrendingToken | null) => void;
  currentUserId: string;
  isAdmin: boolean;
  onTokenSelect?: (
    token: TrendingToken | null,
    address: string | null,
    isViewing: boolean
  ) => void;
  screenerChain: Chain;
  onScreenerChainNavigate: (chain: Chain) => void;
  externalTokenForChart?: TrendingToken | null;
  externalViewingChart?: boolean;
  deepLinkTableOverlay?: null | "loading" | "not-found";
}

function buildChartTitle(t: TrendingToken): string {
  return `${t?.name ?? t?.symbol ?? "Token"} / WETH`;
}

export function TrendingTableContent({
  onReportGenerated,
  currentUserId,
  isAdmin,
  onTokenSelect,
  screenerChain,
  onScreenerChainNavigate,
  externalTokenForChart = null,
  externalViewingChart = false,
  deepLinkTableOverlay = null,
}: TrendingTableContentProps) {
  const deepLinkBlocksTrendingLoaders = deepLinkTableOverlay !== null;

  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  /** The toolbar above the table (inside the scroll area): a new page scrolls back to just under it. */
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const scrollToTableTop = () => {
    const main = mainScrollRef.current;
    const bar = toolbarRef.current;
    if (!main) return;
    const top = bar ? bar.offsetTop + bar.offsetHeight : 0;
    if (main.scrollTop > top) main.scrollTo({ top, behavior: "smooth" });
  };
  /** Horizontal scroll only (nested under vertical main) — fixes iOS biaxial scroll sticking. */
  const horizScrollRef = useRef<HTMLDivElement | null>(null);
  const headerContentRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const goldenRowRichCacheRef = useRef(new Map<string, TrendingToken>());
  const pumpRowRichCacheRef = useRef(new Map<string, TrendingToken>());

  const goldenReportsPillDesktopRef = useRef<HTMLDivElement | null>(null);
  const goldenReportsPillMobileRef = useRef<HTMLDivElement | null>(null);
  const goldenReportImageBtnDesktopRef = useRef<HTMLButtonElement | null>(null);
  const goldenReportImageBtnMobileRef = useRef<HTMLButtonElement | null>(null);
  const goldenReportsTooltipId = useId().replace(/:/g, "");
  const [goldenReportsInfoOpen, setGoldenReportsInfoOpen] = useState(false);
  const lastGoldenTapClientXRef = useRef<number | null>(null);

  const pumpReportsPillDesktopRef = useRef<HTMLDivElement | null>(null);
  const pumpReportsPillMobileRef = useRef<HTMLDivElement | null>(null);
  const pumpReportImageBtnDesktopRef = useRef<HTMLButtonElement | null>(null);
  const pumpReportImageBtnMobileRef = useRef<HTMLButtonElement | null>(null);
  const pumpReportsTooltipId = useId().replace(/:/g, "");
  const [pumpReportsInfoOpen, setPumpReportsInfoOpen] = useState(false);
  const lastPumpTapClientXRef = useRef<number | null>(null);
  const [pendingChartToken, setPendingChartToken] =
    useState<TrendingToken | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchType, setSearchType] = useState<"ticker" | "address" | null>(
    null
  );
  const [isSearchMode, setIsSearchMode] = useState(false);
  const [goldenReportsOnly, setGoldenReportsOnly] = useState(false);
  const [pumpReportsOnly, setPumpReportsOnly] = useState(false);
  const [reportListsPrefetchReady, setReportListsPrefetchReady] =
    useState(false);

  /** Golden / Pump Reports: the toolbar search filters the open list in place (design/reports.html). */
  const [reportsFilter, setReportsFilter] = useState("");
  /** Bumped to empty the toolbar search box (it keeps its own text) when the filter is reset. */
  const [searchBarKey, setSearchBarKey] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const resetReportsFilter = useCallback(() => {
    setReportsFilter("");
    setSearchBarKey((k) => k + 1);
  }, []);
  /** Golden / Pump sort (cards' sort control and the list's column headers). */
  const [reportsSort, setReportsSort] = useState<ReportsSort>(REPORTS_DEFAULT_SORT);
  const onReportsSort = useCallback((key: ReportsSortKey) => {
    setReportsSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: "desc" },
    );
  }, []);

  /** Golden / Pump Reports: List (screener rows) or Cards, remembered per browser like the design. */
  const [reportsLayout, setReportsLayout] = useState<ReportsLayout>("cards");
  const reportsPanelId = useId().replace(/:/g, "");
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(REPORTS_LAYOUT_KEY);
      if (v === "list" || v === "cards") setReportsLayout(v);
    } catch {
      /* storage blocked: keep the default */
    }
  }, []);
  const chooseReportsLayout = useCallback((v: ReportsLayout) => {
    setReportsLayout(v);
    try {
      window.localStorage.setItem(REPORTS_LAYOUT_KEY, v);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
  }, []);

  // Warm Golden/Pump lists after the main table starts, so a later tab click
  // is usually a cache hit. Clicking the tab still fetches immediately.
  useEffect(() => {
    const t = window.setTimeout(() => setReportListsPrefetchReady(true), 800);
    return () => window.clearTimeout(t);
  }, []);

  const queryClient = useQueryClient();
  const prevScreenerChainRef = useRef(screenerChain);
  /** Timeframe of the change and volume columns (design/screener.html #frames). */
  const [frame, setFrame] = useState<ScreenerFrame>(DEFAULT_SCREENER_FRAME);
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching: listFetching,

    total: listTotal,
    totalCapped: listTotalCapped,
    pageIndex,
    pageSize,
    totalPages,
    hasPrev,
    hasNext,
    setPageIndex,
    setPageSize,

    sortField,
    sortDirection,
    onSort,

    isPageLoading,

  } = useTrendingTokens(
    isSearchMode && searchQuery && searchType
      ? {
          search_query: searchQuery,
          search_type: searchType,
          chain: screenerChain,
        }
      : {
          chain: screenerChain,
        },
    {
      enabled: !goldenReportsOnly && !pumpReportsOnly,
      initialSort: { field: "volume", dir: "desc" },
      countTotal: true,
    },
  );

  const {
    data: goldenScreenerPayload,
    isPending: goldenScreenerPending,
    isFetching: goldenScreenerFetching,
    isError: goldenRefreshFailed,
    error: goldenScreenerErr,
    dataUpdatedAt: goldenUpdatedAt,
    refetch: refetchGoldenScreener,
  } = useQuery({
    queryKey: ["golden-screener-tokens"],
    queryFn: async () => {
      const res = await fetch("/api/golden-reports/screener-tokens", {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Golden Reports list failed: ${res.statusText}`);
      }
      return res.json() as Promise<{
        ok?: boolean;
        items?: unknown[];
        registryCount?: number;
      }>;
    },
    enabled: goldenReportsOnly || reportListsPrefetchReady,
    staleTime: 5 * 60_000,
    // Live colours (owner request): the server keeps this list for 60 s and a cron refreshes it every
    // minute, so this reads its cache.
    refetchInterval: goldenReportsOnly ? REPORTS_LIST_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  const {
    data: pumpScreenerPayload,
    isPending: pumpScreenerPending,
    isFetching: pumpScreenerFetching,
    isError: pumpRefreshFailed,
    error: pumpScreenerErr,
    dataUpdatedAt: pumpUpdatedAt,
    refetch: refetchPumpScreener,
  } = useQuery({
    queryKey: ["pump-screener-tokens"],
    queryFn: async () => {
      const res = await fetch("/api/pump-reports/screener-tokens", {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Pump Reports list failed: ${res.statusText}`);
      }
      return res.json() as Promise<{
        ok?: boolean;
        items?: unknown[];
        registryCount?: number;
      }>;
    },
    enabled: pumpReportsOnly || reportListsPrefetchReady,
    staleTime: 5 * 60_000,
    refetchInterval: pumpReportsOnly ? REPORTS_LIST_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  /* Nothing to show: a failed refresh of a list that is there keeps the list. */
  const goldenScreenerError = goldenRefreshFailed && goldenScreenerPayload === undefined;
  const pumpScreenerError = pumpRefreshFailed && pumpScreenerPayload === undefined;

  const { data: goldenProjectKeysPayload } = useQuery({
    queryKey: ["golden-report-project-keys"],
    queryFn: async () => {
      const res = await fetch("/api/golden-reports/project-keys", {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Golden registry keys failed: ${res.statusText}`);
      }
      return res.json() as Promise<{ ok?: boolean; keys?: unknown[] }>;
    },
    staleTime: 60_000,
  });

  const { data: pumpProjectKeysPayload } = useQuery({
    queryKey: ["pump-report-project-keys"],
    queryFn: async () => {
      const res = await fetch("/api/pump-reports/project-keys", {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Pump registry keys failed: ${res.statusText}`);
      }
      return res.json() as Promise<{ ok?: boolean; keys?: unknown[] }>;
    },
    staleTime: 60_000,
  });

  const goldenProjectKeySet = useMemo(() => {
    const raw = goldenProjectKeysPayload?.keys;
    if (!Array.isArray(raw)) return new Set<string>();
    return new Set(
      raw.filter((k): k is string => typeof k === "string" && k.length > 0),
    );
  }, [goldenProjectKeysPayload]);

  const pumpProjectKeySet = useMemo(() => {
    const raw = pumpProjectKeysPayload?.keys;
    if (!Array.isArray(raw)) return new Set<string>();
    return new Set(
      raw.filter((k): k is string => typeof k === "string" && k.length > 0),
    );
  }, [pumpProjectKeysPayload]);

  useEffect(() => {
    if (!goldenReportsOnly) goldenRowRichCacheRef.current.clear();
  }, [goldenReportsOnly]);

  useEffect(() => {
    if (!pumpReportsOnly) pumpRowRichCacheRef.current.clear();
  }, [pumpReportsOnly]);

  const goldenBaseItems = useMemo(() => {
    const raw = goldenScreenerPayload?.items;
    if (!Array.isArray(raw)) return [];
    // Base only: RaptorX has no pages for tokens on other chains.
    const incoming = (raw as TrendingToken[]).filter((x) => isBaseToken(x));
    return applyScreenerRowRichCache(
      incoming,
      goldenRowRichCacheRef.current,
    );
  }, [goldenScreenerPayload]);

  const pumpBaseItems = useMemo(() => {
    const raw = pumpScreenerPayload?.items;
    if (!Array.isArray(raw)) return [];
    // Base only: RaptorX has no pages for tokens on other chains.
    const incoming = (raw as TrendingToken[]).filter((x) => isBaseToken(x));
    return applyScreenerRowRichCache(incoming, pumpRowRichCacheRef.current);
  }, [pumpScreenerPayload]);

  const goldenAgeQueryKey = useMemo(
    () =>
      [
        "golden-screener-ages",
        goldenBaseItems.map((t) => t.tokenAddress ?? "").join("|"),
      ] as const,
    [goldenBaseItems],
  );

  const pumpAgeQueryKey = useMemo(
    () =>
      [
        "pump-screener-ages",
        pumpBaseItems.map((t) => t.tokenAddress ?? "").join("|"),
      ] as const,
    [pumpBaseItems],
  );

  const {
    data: goldenAgesPayload,
    isPending: goldenAgesPending,
    isFetching: goldenAgesFetching,
  } = useQuery({
    queryKey: goldenAgeQueryKey,
    queryFn: async () => {
      const res = await fetch("/api/golden-reports/screener-tokens/ages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ items: goldenBaseItems }),
      });
      if (!res.ok) {
        throw new Error(`Golden Reports ages failed: ${res.statusText}`);
      }
      return res.json() as Promise<{
        ok?: boolean;
        ages?: Record<string, number | undefined>;
      }>;
    },
    enabled: goldenBaseItems.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  const {
    data: pumpAgesPayload,
    isPending: pumpAgesPending,
    isFetching: pumpAgesFetching,
  } = useQuery({
    queryKey: pumpAgeQueryKey,
    queryFn: async () => {
      const res = await fetch("/api/pump-reports/screener-tokens/ages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ items: pumpBaseItems }),
      });
      if (!res.ok) {
        throw new Error(`Pump Reports ages failed: ${res.statusText}`);
      }
      return res.json() as Promise<{
        ok?: boolean;
        ages?: Record<string, number | undefined>;
      }>;
    },
    enabled: pumpBaseItems.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });

  const goldenRawItems = useMemo(
    () => mergeScreenerTokenAges(goldenBaseItems, goldenAgesPayload?.ages),
    [goldenBaseItems, goldenAgesPayload?.ages],
  );

  const pumpRawItems = useMemo(
    () => mergeScreenerTokenAges(pumpBaseItems, pumpAgesPayload?.ages),
    [pumpBaseItems, pumpAgesPayload?.ages],
  );

  const goldenAgesLoading =
    goldenReportsOnly &&
    goldenBaseItems.length > 0 &&
    (goldenAgesPending || goldenAgesFetching);

  const pumpAgesLoading =
    pumpReportsOnly &&
    pumpBaseItems.length > 0 &&
    (pumpAgesPending || pumpAgesFetching);

  const goldenRegistryCount = Math.max(
    typeof goldenScreenerPayload?.registryCount === "number"
      ? goldenScreenerPayload.registryCount
      : 0,
    goldenProjectKeySet.size,
  );

  const pumpRegistryCount = Math.max(
    typeof pumpScreenerPayload?.registryCount === "number"
      ? pumpScreenerPayload.registryCount
      : 0,
    pumpProjectKeySet.size,
  );

  const goldenFetchSettled =
    !goldenReportsOnly ||
    goldenScreenerError ||
    goldenScreenerPayload !== undefined;

  const pumpFetchSettled =
    !pumpReportsOnly || pumpScreenerError || pumpScreenerPayload !== undefined;

  /** Keep loading until first successful payload — avoids empty flash after cache reset / refetch. */
  const goldenTableStillLoading =
    goldenReportsOnly &&
    (!goldenFetchSettled ||
      goldenScreenerPending ||
      (goldenScreenerFetching &&
        goldenBaseItems.length === 0 &&
        goldenRegistryCount > 0));

  const pumpTableStillLoading =
    pumpReportsOnly &&
    (!pumpFetchSettled ||
      pumpScreenerPending ||
      (pumpScreenerFetching &&
        pumpBaseItems.length === 0 &&
        pumpRegistryCount > 0));

  const goldenMetadataGap =
    goldenReportsOnly &&
    goldenFetchSettled &&
    !goldenScreenerError &&
    goldenRegistryCount > 0 &&
    goldenBaseItems.length === 0;

  const pumpMetadataGap =
    pumpReportsOnly &&
    pumpFetchSettled &&
    !pumpScreenerError &&
    pumpRegistryCount > 0 &&
    pumpBaseItems.length === 0;

  /* Golden / Pump: the same Dex market overlay as the main list (Mcap, Price, the pair's windows, every
     20 s), so their figures turn green / red / gold too (owner request). */
  /** The first figures are in: the refreshes may read prices on chain. */
  const reportLiveReadyRef = useRef(false);
  const lastLivePricesRef = useRef(
    new Map<string, { at: number; usdPrice?: number; marketCap?: number }>(),
  );
  const reportBaseRows = goldenReportsOnly
    ? goldenRawItems
    : pumpReportsOnly
      ? pumpRawItems
      : NO_ROWS;
  const {
    data: reportMarketPayload,
    isFetched: reportMarketFetched,
    isError: reportMarketError,
    dataUpdatedAt: reportMarketUpdatedAt,
  } = useQuery({
    queryKey: [
      "report-row-market",
      goldenReportsOnly ? "golden" : "pump",
      reportBaseRows.map((t) => t.tokenAddress ?? "").join("|"),
    ],
    queryFn: async () => {
      const res = await fetch("/api/trending/market", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          chain: "all",
          live: reportLiveReadyRef.current,
          items: reportBaseRows.map((t) => ({
            tokenAddress: t.tokenAddress,
            chainId: t.chainId,
          })),
        }),
      });
      if (!res.ok) throw new Error(`Report market overlay failed: ${res.statusText}`);
      const json = (await res.json()) as { ok?: boolean; items?: OverlayToken[] };
      return json.items
        ? { ...json, items: keepLivePrices(json.items, lastLivePricesRef.current) }
        : json;
    },
    enabled: reportBaseRows.length > 0,
    staleTime: 15_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    reportLiveReadyRef.current = reportMarketPayload !== undefined;
  }, [reportMarketPayload]);
  /* …and their prices read on chain every few seconds, like the list's (owner: the same row and colour rules). */
  const reportPriceAddresses = useMemo(
    () =>
      reportBaseRows
        .filter((t) => String(t.chainId ?? "base").toLowerCase() === "base")
        .map((t) => String(t.tokenAddress ?? "").toLowerCase())
        .filter(Boolean)
        .sort()
        .join(","),
    [reportBaseRows],
  );
  const {
    data: reportPrices,
    dataUpdatedAt: reportPricesAt,
    isError: reportPricesFailed,
  } = useListPrices(
    "base",
    reportPriceAddresses,
    (goldenReportsOnly || pumpReportsOnly) && reportPriceAddresses !== "" && reportMarketFetched,
    lastLivePricesRef,
  );
  const reportPricedRef = useRef(new WeakMap<TrendingToken, PricedRow>());
  const reportLiveRows = useMemo(
    () =>
      withListPrices(
        mergeReportMarket(reportBaseRows, reportMarketPayload?.items),
        reportPrices,
        reportPricedRef.current,
      ),
    [reportBaseRows, reportMarketPayload?.items, reportPrices],
  );

  /** Sorted, before the search filter. */
  const goldenSortedRows = useMemo(
    () => (goldenReportsOnly ? sortReportRows(reportLiveRows, reportsSort) : []),
    [goldenReportsOnly, reportLiveRows, reportsSort],
  );

  const pumpSortedRows = useMemo(
    () => (pumpReportsOnly ? sortReportRows(reportLiveRows, reportsSort) : []),
    [pumpReportsOnly, reportLiveRows, reportsSort],
  );

  const reportsQuery = normalizeReportsQuery(reportsFilter);

  /** (a row whose figures and place didn't change stays the same object: it doesn't render again) */
  const rankedRef = useRef(new WeakMap<TrendingToken, { rank: number; row: TrendingToken }>());
  const goldenRowsWithRank = useMemo(
    () => withRanks(goldenSortedRows.filter((row) => reportMatches(row, reportsQuery)), rankedRef.current),
    [goldenSortedRows, reportsQuery],
  );

  const pumpRowsWithRank = useMemo(
    () => withRanks(pumpSortedRows.filter((row) => reportMatches(row, reportsQuery)), rankedRef.current),
    [pumpSortedRows, reportsQuery],
  );

  useEffect(() => {
    if (prevScreenerChainRef.current === screenerChain) return;
    prevScreenerChainRef.current = screenerChain;
    setPageIndex(1);
  }, [screenerChain, setPageIndex]);

  const rows = Array.isArray(data) ? data : [];
  /** Nothing to show. (One failed refresh of a list we already have must not take the list away.) */
  const listFailed = isError && rows.length === 0;

  const trendingMarketQueryKey = useMemo(
    () =>
      [
        "trending-row-market",
        screenerChain,
        // sorted: the list reorders with every refetch (volumes change) and that is no reason to start the
        // prices over
        rows
          .map((t) => t.tokenAddress ?? "")
          .sort()
          .join("|"),
      ] as const,
    [screenerChain, rows],
  );
  /* The pair's figures (which pool, its windows, first prices); the prices themselves: below. */
  const {
    data: trendingMarketPayload,
    isFetched: trendingMarketFetched,
    isError: trendingMarketError,
    dataUpdatedAt: trendingMarketUpdatedAt,
  } = useQuery({
    queryKey: trendingMarketQueryKey,
    queryFn: async () => {
      const res = await fetch("/api/trending/market", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ chain: screenerChain, items: rows }),
      });
      if (!res.ok) {
        throw new Error(`Trending market overlay failed: ${res.statusText}`);
      }
      return (await res.json()) as { ok?: boolean; items?: OverlayToken[] };
    },
    enabled: rows.length > 0 && !goldenReportsOnly && !pumpReportsOnly,
    // a token joins or leaves the page: the others keep their prices meanwhile
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[1] === screenerChain ? prev : undefined,
    staleTime: OVERLAY_REFRESH_MS - 2_000,
    refetchInterval: OVERLAY_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  const marketOverlayReady =
    goldenReportsOnly ||
    pumpReportsOnly ||
    rows.length === 0 ||
    trendingMarketFetched ||
    trendingMarketError;

  const rowsWithMarket = useMemo(
    () =>
      withoutZeroMarketCap(
        mergeScreenerTokenMarket(rows, trendingMarketPayload?.items, marketOverlayReady),
        Boolean(trendingMarketPayload?.items?.length),
      ),
    [rows, trendingMarketPayload?.items, marketOverlayReady],
  );

  /* The prices (owner request: the rows move with every cent, fast): small and often, after the first paint. */
  const priceAddresses = useMemo(
    () =>
      rows
        .map((t) => t.tokenAddress ?? "")
        .filter(Boolean)
        .sort()
        .join(","),
    [rows],
  );
  const {
    data: listPrices,
    dataUpdatedAt: listPricesAt,
    isError: listPricesFailed,
  } = useListPrices(
    screenerChain,
    priceAddresses,
    rows.length > 0 &&
      priceAddresses !== "" &&
      trendingMarketFetched &&
      !goldenReportsOnly &&
      !pumpReportsOnly,
    lastLivePricesRef,
  );

  const pendingAgeItems = useMemo(() => {
    if (goldenReportsOnly || pumpReportsOnly) return [];
    return rowsWithMarket.filter((t) => !hasUsableTokenCreatedAt(t.createdAt));
  }, [goldenReportsOnly, pumpReportsOnly, rowsWithMarket]);

  const trendingAgeQueryKey = useMemo(
    () =>
      [
        "trending-row-ages",
        pendingAgeItems.map((t) => t.tokenAddress ?? "").join("|"),
      ] as const,
    [pendingAgeItems],
  );

  const { data: trendingAgesPayload } = useQuery({
    queryKey: trendingAgeQueryKey,
    queryFn: async () => {
      const res = await fetch("/api/trending/ages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ items: pendingAgeItems }),
      });
      if (!res.ok) {
        throw new Error(`Trending ages failed: ${res.statusText}`);
      }
      return res.json() as Promise<{
        ok?: boolean;
        ages?: Record<string, number | undefined>;
      }>;
    },
    enabled: pendingAgeItems.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const rowsWithAges = useMemo(
    () => mergeScreenerTokenAges(rowsWithMarket, trendingAgesPayload?.ages),
    [rowsWithMarket, trendingAgesPayload?.ages],
  );

  /** 5m / 1h / 6h figures arrive with the market overlay, so those sorts happen here. */
  const frameSortedRows = useMemo(() => {
    const byFrame =
      sortField === "change" || (sortField === "volume" && frame !== "24h");
    if (!byFrame || !sortDirection) return rowsWithAges;
    return sortRowsByFrame(
      rowsWithAges,
      sortField,
      sortDirection,
      frame,
      (pageIndex - 1) * pageSize + 1,
    );
  }, [rowsWithAges, sortField, sortDirection, frame, pageIndex, pageSize]);

  const pricedRowsRef = useRef(new WeakMap<TrendingToken, PricedRow>());
  const pricedRows = useMemo(
    () => withListPrices(frameSortedRows, listPrices, pricedRowsRef.current),
    [frameSortedRows, listPrices],
  );

  const displayRows = goldenReportsOnly
    ? goldenRowsWithRank
    : pumpReportsOnly
      ? pumpRowsWithRank
      : pricedRows;

  /* Reports: unsorted and unfiltered, so a new sort or a search doesn't ask for the lines again. */
  const sparkRows = goldenReportsOnly || pumpReportsOnly ? reportLiveRows : displayRows;
  const { series: sparklineSeries, isFetching: sparklinesFetching } =
    useTrendingSparklines(sparkRows);

  /* Live list (owner request): the list's refreshes. `market` = the Dex overlay's last update (Mcap,
     Price, the pair's windows, the trend lines' new points); `list` = each /api/trending refetch
     that settles (Liquidity, 24h change / volume). Golden / Pump: their own list and overlay. */
  const [listTick, setListTick] = useState(0);
  const listWasFetchingRef = useRef(false);
  useEffect(() => {
    if (listWasFetchingRef.current && !listFetching && !isError) setListTick((n) => n + 1);
    listWasFetchingRef.current = listFetching;
  }, [listFetching, isError]);
  const reportsView = goldenReportsOnly || pumpReportsOnly;
  const reportsListTick = goldenReportsOnly ? goldenUpdatedAt : pumpUpdatedAt;
  /* Not before the first live prices (they are a newer source than the overlay's, not a move); without any,
     the overlay's own refreshes. */
  const pricesAt = listPrices ? listPricesAt : listPricesFailed ? trendingMarketUpdatedAt : 0;
  const marketStepRef = useRef(0);
  // (the same for every render at one `pricesAt`)
  if (pricesAt - marketStepRef.current >= PRICE_STEP_MIN_MS) {
    marketStepRef.current = pricesAt;
  }
  const marketStep = marketStepRef.current;
  const reportPricesStep = reportPrices
    ? reportPricesAt
    : reportPricesFailed || !reportPriceAddresses
      ? reportMarketUpdatedAt
      : 0;
  const reportStepRef = useRef(0);
  if (reportPricesStep - reportStepRef.current >= PRICE_STEP_MIN_MS) {
    reportStepRef.current = reportPricesStep;
  }
  const reportStep = reportStepRef.current;
  const liveTicks = useMemo<LiveTicks>(
    () =>
      reportsView
        ? {
            list: reportsListTick,
            // not before the first prices: they are a new source, not a move
            market: reportStep || undefined,
          }
        : { list: listTick, market: marketStep || undefined },
    [reportsView, reportsListTick, reportStep, listTick, marketStep],
  );
  /* Trend lines: 24h history + a new point per market refresh (liveSeries.ts). The list waits for the
     overlay (the pair's 6h / 1h / 5m figures) and the Birdeye history before building a row's line. */
  const liveSpark = useLiveSparkSeries(
    sparkRows,
    sparklineSeries,
    (reportsView ? reportMarketFetched || reportMarketError : marketOverlayReady) &&
      !sparklinesFetching,
    // (not at every price refresh: the line would lose its 24 h to a few minutes of live points)
    Math.floor((reportsView ? reportStep : marketStep) / SPARK_POINT_MS) || null,
  );
  const rowTicks = useRowTicks(
    displayRows,
    liveRowKey,
    liveTicks,
    reportsView ? reportMarketUpdatedAt : trendingMarketUpdatedAt,
    true,
  );
  /* Rows change places with their price in the list's default order (Volume, highest first; Golden / Pump:
     24h change, gainers first). A column the trader sorts by, and search results, keep their own order. */
  const priceMoves = reportsView
    ? reportsSort.key === REPORTS_DEFAULT_SORT.key &&
      reportsSort.dir === REPORTS_DEFAULT_SORT.dir &&
      !reportsQuery
    : !isSearchMode && (sortField == null || (sortField === "volume" && sortDirection === "desc"));

  /* The Reports filter starts empty on the way in and doesn't outlive the view (it would sit in the
     box as an unsent screener search). Switching Golden <-> Pump keeps it, like the design. */
  const reportsOpen = goldenReportsOnly || pumpReportsOnly;
  const prevReportsOpenRef = useRef(reportsOpen);
  useEffect(() => {
    if (prevReportsOpenRef.current === reportsOpen) return;
    prevReportsOpenRef.current = reportsOpen;
    resetReportsFilter();
  }, [reportsOpen, resetReportsFilter]);

  const leaveReports = useCallback(() => {
    setGoldenReportsOnly(false);
    setPumpReportsOnly(false);
  }, []);

  useEffect(() => {
    window.addEventListener(SCREENER_HOME_EVENT, leaveReports);
    return () => window.removeEventListener(SCREENER_HOME_EVENT, leaveReports);
  }, [leaveReports]);

  const handleScreenerChainNavigate = useCallback(
    (chain: Chain) => {
      setGoldenReportsOnly(false);
      setPumpReportsOnly(false);
      onScreenerChainNavigate(chain);
    },
    [onScreenerChainNavigate],
  );

  /** Per contract: survives TableRow → DexscreenerView and duplicate early-return calls. */
  const lastReportTokenByAddressRef = useRef(new Map<string, TrendingToken>());
  /* Generating a report into the sidebar: the token view's Full Report (DexscreenerView). The list's
     rows and cards link to the Full Report page instead (TableRow). */
  const { generateFromToken: hookGenerateFromToken } = useGenerateRexReport({
    onReportGenerated: (r) => {
      const addr = r?.contractAddress ? String(r.contractAddress).trim() : "";
      let t: TrendingToken | null = null;
      if (addr) {
        const evm = addr.startsWith("0x");
        const keyLow = evm ? addr.toLowerCase() : addr;
        t =
          lastReportTokenByAddressRef.current.get(addr) ??
          (evm ? lastReportTokenByAddressRef.current.get(keyLow) ?? null : null);
        lastReportTokenByAddressRef.current.delete(addr);
        if (evm) lastReportTokenByAddressRef.current.delete(keyLow);
      }
      onReportGenerated?.(r, t);
    },
    userId: currentUserId,
  });
  const generateFromToken = useCallback(
    async (t: TrendingToken) => {
      const addr = (t?.tokenAddress ?? "").trim();
      if (addr) {
        lastReportTokenByAddressRef.current.set(addr, t);
        if (addr.startsWith("0x")) {
          lastReportTokenByAddressRef.current.set(addr.toLowerCase(), t);
        }
      }
      return await hookGenerateFromToken(t);
    },
    [hookGenerateFromToken],
  );

  const lastListStateRef = useRef<{
    pageIndex: number;
    scrollTop: number;
    scrollLeft: number;
  }>({
    pageIndex: 1,
    scrollTop: 0,
    scrollLeft: 0,
  });

  // helper to capture list state before leaving
  const captureListState = () => {
    lastListStateRef.current = {
      pageIndex,
      scrollTop: mainScrollRef.current?.scrollTop ?? 0,
      scrollLeft:
        horizScrollRef.current?.scrollLeft ??
        mainScrollRef.current?.scrollLeft ??
        0,
    };
  };

  // helper to restore after coming back
  const restoreListState = () => {
    const { pageIndex: p, scrollTop, scrollLeft } = lastListStateRef.current;

    // 1) restore page first (this may re-render/fetch)
    if (p && p !== pageIndex) setPageIndex(p);

    // 2) after layout is measured, restore scroll positions
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (mainScrollRef.current) {
          mainScrollRef.current.scrollTop = scrollTop;
        }
        if (horizScrollRef.current) {
          horizScrollRef.current.scrollLeft = scrollLeft;
        }
        if (topScrollRef.current) {
          topScrollRef.current.scrollLeft = scrollLeft;
        }
        syncHeaderScrollPosition(scrollLeft);
      });
    });
  };

  const openChartNow = (t: TrendingToken) => {
    const addr = t?.tokenAddress || "";
    if (!addr) return;

    // Wait for the Dex pair so the embed matches the row's Mcap, instead of
    // opening on the token address (wrong chart) or Birdeye numbers.
    if (!t.pairAddress && !goldenReportsOnly && !pumpReportsOnly && !marketOverlayReady) {
      setPendingChartToken(t);
      return;
    }

    captureListState();
    handleClearSearch({ keepPage: true });
    onTokenSelect?.(t, addr, true);
  };
  /* One function for the rows' whole life (TableRow is memoised); it always runs the latest version. */
  const openChartRef = useRef(openChartNow);
  useEffect(() => {
    openChartRef.current = openChartNow;
  });
  const handleOpenChart = useCallback((t: TrendingToken) => openChartRef.current(t), []);

  useEffect(() => {
    if (!pendingChartToken?.tokenAddress) return;
    const key = String(pendingChartToken.tokenAddress).toLowerCase();
    const updated =
      rowsWithAges.find(
        (r) => String(r.tokenAddress ?? "").toLowerCase() === key,
      ) ?? pendingChartToken;

    if (updated.pairAddress) {
      setPendingChartToken(null);
      captureListState();
      handleClearSearch({ keepPage: true });
      onTokenSelect?.(updated, updated.tokenAddress || "", true);
      return;
    }

    if (marketOverlayReady) {
      setPendingChartToken(null);
      captureListState();
      handleClearSearch({ keepPage: true });
      onTokenSelect?.(updated, updated.tokenAddress || "", true);
    }
  }, [pendingChartToken, rowsWithAges, marketOverlayReady, onTokenSelect]);

  useEffect(() => {
    setPendingChartToken(null);
  }, [screenerChain, goldenReportsOnly, pumpReportsOnly]);

  const handleBackFromChart = () => {
    onTokenSelect?.(null, null, false);

    // ⬇️ restore the page/scroll
    restoreListState();
  };

  const handleSearch = (query: string, type: "ticker" | "address") => {
    setGoldenReportsOnly(false);
    setPumpReportsOnly(false);
    setSearchQuery(query);
    setSearchType(type);
    setIsSearchMode(true);
    setPageIndex(1);
  };

  const handleClearSearch = (opts?: { keepPage?: boolean }) => {
    setSearchQuery("");
    setSearchType(null);
    setIsSearchMode(false);
    if (!opts?.keepPage) setPageIndex(1); // <-- only reset when not told to keep
  };

  const toggleGoldenReports = useCallback(() => {
    setGoldenReportsOnly((prev) => {
      const turningOn = !prev;
      if (turningOn) {
        setPumpReportsOnly(false);
        setSearchQuery("");
        setSearchType(null);
        setIsSearchMode(false);
        void queryClient.invalidateQueries({
          queryKey: ["golden-screener-tokens"],
        });
        void queryClient.invalidateQueries({
          queryKey: ["golden-screener-ages"],
        });
      }
      return turningOn;
    });
  }, [queryClient]);

  const togglePumpReports = useCallback(() => {
    setPumpReportsOnly((prev) => {
      const turningOn = !prev;
      if (turningOn) {
        setGoldenReportsOnly(false);
        setSearchQuery("");
        setSearchType(null);
        setIsSearchMode(false);
        void queryClient.invalidateQueries({
          queryKey: ["pump-screener-tokens"],
        });
        void queryClient.invalidateQueries({
          queryKey: ["pump-screener-ages"],
        });
      }
      return turningOn;
    });
  }, [queryClient]);

  /**
   * The header search's Golden / Pump Reports pages: `?reports=golden|pump` on load (then dropped from
   * the address bar), or the in-place request while this list is on screen (shellActions.ts).
   */
  const openReportsRef = useRef<(type: ScreenerReportsType) => boolean>(() => false);
  openReportsRef.current = (type) => {
    if (externalViewingChart) return false; // a token page: the search navigates to the list instead
    if (type === "golden" && !goldenReportsOnly) toggleGoldenReports();
    if (type === "pump" && !pumpReportsOnly) togglePumpReports();
    return true;
  };
  useEffect(() => {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get(REX_SCREENER_REPORTS_PARAM);
    if (fromUrl === "golden" || fromUrl === "pump") {
      openReportsRef.current(fromUrl);
      url.searchParams.delete(REX_SCREENER_REPORTS_PARAM);
      window.history.replaceState(
        window.history.state,
        "",
        url.pathname + url.search + url.hash,
      );
    }
    const onRequest = (e: Event) => {
      const type = (e as CustomEvent<unknown>).detail;
      if ((type === "golden" || type === "pump") && openReportsRef.current(type)) {
        e.preventDefault();
      }
    };
    window.addEventListener(REX_SCREENER_REPORTS_EVENT, onRequest);
    return () => window.removeEventListener(REX_SCREENER_REPORTS_EVENT, onRequest);
  }, []);

  const handleGoldenButtonPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      lastGoldenTapClientXRef.current = e.clientX;
    },
    [],
  );

  const handleGoldenButtonClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const pointerX = lastGoldenTapClientXRef.current ?? e.clientX;
      lastGoldenTapClientXRef.current = null;
      if (isInGoldenInfoZone(pointerX, e.currentTarget)) {
        setGoldenReportsInfoOpen((prev) => !prev);
        return;
      }
      setGoldenReportsInfoOpen(false);
      toggleGoldenReports();
    },
    [toggleGoldenReports],
  );

  const handlePumpButtonPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      lastPumpTapClientXRef.current = e.clientX;
    },
    [],
  );

  const handlePumpButtonClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const pointerX = lastPumpTapClientXRef.current ?? e.clientX;
      lastPumpTapClientXRef.current = null;
      if (isInGoldenInfoZone(pointerX, e.currentTarget)) {
        setPumpReportsInfoOpen((prev) => !prev);
        return;
      }
      setPumpReportsInfoOpen(false);
      togglePumpReports();
    },
    [togglePumpReports],
  );

  useEffect(() => {
    if (!goldenReportsInfoOpen) return;
    const closeInfo = () => setGoldenReportsInfoOpen(false);
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeInfo();
    };
    document.addEventListener("pointerdown", closeInfo);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", closeInfo);
      document.removeEventListener("keydown", onEscape);
    };
  }, [goldenReportsInfoOpen]);

  useEffect(() => {
    if (!pumpReportsInfoOpen) return;
    const closeInfo = () => setPumpReportsInfoOpen(false);
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeInfo();
    };
    document.addEventListener("pointerdown", closeInfo);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", closeInfo);
      document.removeEventListener("keydown", onEscape);
    };
  }, [pumpReportsInfoOpen]);

  // --- State
  const [ghostWidth, setGhostWidth] = useState(1);
  const [ready, setReady] = useState(false); // when true, allow top bar interaction
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const syncHeaderScrollPosition = useCallback((left: number) => {
    if (!headerContentRef.current) return;
    headerContentRef.current.style.transform = `translateX(-${left}px)`;
    // Pinned header cells (rank + token) undo the shift so they stay over the pinned row cells.
    headerContentRef.current.style.setProperty("--rx-hscroll", `${left}px`);
  }, []);

  // prevent scroll feedback loops
  const syncingFrom = useRef<"top" | "horiz" | null>(null);

  /**
   * The head and toolbar scroll with the rows, so the table's top moves: keep it on the frame as
   * --rx-list-top for the loaders and messages that cover the table.
   */
  useEffect(() => {
    const frame = frameRef.current;
    const main = mainScrollRef.current;
    const bar = toolbarRef.current;
    if (!frame || !main || !bar) return;
    let raf = 0;
    const sync = () => {
      raf = 0;
      const top = main.offsetTop + bar.offsetTop + bar.offsetHeight - main.scrollTop;
      frame.style.setProperty("--rx-list-top", `${Math.max(main.offsetTop, Math.round(top))}px`);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    sync();
    main.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(bar);
    ro.observe(main);
    return () => {
      main.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [externalViewingChart, externalTokenForChart?.tokenAddress, goldenReportsOnly, pumpReportsOnly]);

  // ---- Measuring ----
  const measure = useCallback(() => {
    const content = contentRef.current;
    const main = mainScrollRef.current;
    const horiz = horizScrollRef.current;
    if (!content || !main || !horiz) return;

    const widths = [
      content.scrollWidth,
      content.clientWidth,
      content.offsetWidth,
      horiz.scrollWidth,
      horiz.clientWidth,
      main.clientWidth,
    ].map((n) => (typeof n === "number" ? n : 0));
    const width = Math.max(...widths, 1);
    const hasOverflow = width > main.clientWidth + 1;

    setGhostWidth(width);
    setHasHorizontalOverflow(hasOverflow);

    if (topScrollRef.current) {
      topScrollRef.current.scrollLeft = horiz.scrollLeft;
    }
    syncHeaderScrollPosition(horiz.scrollLeft);
  }, []);

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    displayRows.length,
    sortField,
    sortDirection,
    pageSize,
    pageIndex,
    sparklinesFetching,
    sparklineSeries,
  ]);

  const deferredMeasure = useCallback(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        measure();
        setReady(true);
      });
    });
  }, [measure]);

  useEffect(() => {
    const fontsReady = (document as any)?.fonts?.ready;
    if (fontsReady?.then) {
      fontsReady.then(deferredMeasure);
    }
  }, [deferredMeasure]);

  useEffect(() => {
    if (!externalViewingChart || !externalTokenForChart?.tokenAddress) {
      setReady(false);
      deferredMeasure();
      const t = setTimeout(deferredMeasure, 60);
      return () => clearTimeout(t);
    }
  }, [externalViewingChart, externalTokenForChart?.tokenAddress, deferredMeasure]);

  useEffect(() => {
    const onResize = () => deferredMeasure();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [deferredMeasure]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => deferredMeasure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [deferredMeasure]);

  const onTopScroll = (e: UIEvent<HTMLDivElement>) => {
    if (syncingFrom.current === "horiz") {
      syncingFrom.current = null;
      return;
    }
    const top = e.currentTarget;
    const horiz = horizScrollRef.current;
    if (!horiz) return;

    syncingFrom.current = "top";
    horiz.scrollLeft = top.scrollLeft;
    syncHeaderScrollPosition(top.scrollLeft);
    requestAnimationFrame(() => {
      if (syncingFrom.current === "top") syncingFrom.current = null;
    });
  };

  const onHorizScroll = (e: UIEvent<HTMLDivElement>) => {
    if (syncingFrom.current === "top") {
      syncingFrom.current = null;
      return;
    }
    const horiz = e.currentTarget;
    const top = topScrollRef.current;
    if (!top) return;

    syncingFrom.current = "horiz";
    top.scrollLeft = horiz.scrollLeft;
    syncHeaderScrollPosition(horiz.scrollLeft);
    requestAnimationFrame(() => {
      if (syncingFrom.current === "horiz") syncingFrom.current = null;
    });
  };

  /** While browsing Golden/Pump lists, do not block the table with URL token resolution overlay. */
  const suppressDeepLinkTableOverlay =
    goldenReportsOnly || pumpReportsOnly;

  // --- Centered overlay: while a /[chain]/[token] deep link shows loading or not-found, only show the
  // deep-link overlay — avoid stacking "Loading token…" with page/trending loaders.
  const showCenteredOverlay =
    (goldenReportsOnly && goldenTableStillLoading) ||
    (goldenReportsOnly && goldenScreenerError) ||
    (pumpReportsOnly && pumpTableStillLoading) ||
    (pumpReportsOnly && pumpScreenerError) ||
    (!goldenReportsOnly &&
      !pumpReportsOnly &&
      ((isLoading && rows.length === 0 && !deepLinkBlocksTrendingLoaders) ||
        listFailed));

  // Chart only when URL + shell agree (row click, Generate, or deep link).
  if (externalViewingChart && externalTokenForChart?.tokenAddress) {
    const addr = externalTokenForChart.tokenAddress;
    const title = buildChartTitle(externalTokenForChart);
    return (
      <DexscreenerView
        token={externalTokenForChart}
        tokenAddress={addr}
        title={title}
        onBack={handleBackFromChart}
        currentUserId={currentUserId}
        generateFromToken={generateFromToken}
      />
    );
  }

  const reportsMode = goldenReportsOnly || pumpReportsOnly;
  const showReportCards = reportsMode && reportsLayout === "cards";

  /** Golden / Pump: the count sits next to the sort in the view head ("8 reports"). */
  const reportsCountLabel = goldenReportsOnly
    ? goldenTableStillLoading
      ? null
      : `${displayRows.length} report${displayRows.length === 1 ? "" : "s"}`
    : pumpReportsOnly
      ? pumpTableStillLoading
        ? null
        : `${displayRows.length} report${displayRows.length === 1 ? "" : "s"}`
      : null;

  const tableCountLabel = reportsMode
    ? null
    : isLoading && rows.length === 0
      ? null
      : `${displayRows.length.toLocaleString("en-US")} token${displayRows.length === 1 ? "" : "s"}`;
  /** The 4,760 of "25/4,760 tokens" (owner request), once the chain's list has been counted. */
  const tableTotalLabel =
    tableCountLabel &&
    !isSearchMode &&
    typeof listTotal === "number" &&
    listTotal >= displayRows.length
      ? `${listTotal.toLocaleString("en-US")}${listTotalCapped ? "+" : ""}`
      : null;

  /** Tab badges: the loaded list when we have it, else the registry size. */
  const goldenTabCount = Array.isArray(goldenScreenerPayload?.items)
    ? goldenBaseItems.length
    : goldenRegistryCount > 0
      ? goldenRegistryCount
      : null;
  const pumpTabCount = Array.isArray(pumpScreenerPayload?.items)
    ? pumpBaseItems.length
    : pumpRegistryCount > 0
      ? pumpRegistryCount
      : null;

  /** Golden / Pump: the search left nothing to show (the list itself has reports). */
  const reportsBaseCount = goldenReportsOnly
    ? goldenSortedRows.length
    : pumpReportsOnly
      ? pumpSortedRows.length
      : 0;
  const reportsNoMatch =
    reportsMode &&
    reportsQuery.length > 0 &&
    reportsBaseCount > 0 &&
    displayRows.length === 0;

  const clearReportsSearch = () => {
    resetReportsFilter();
    // The box remounts empty on the next commit: put the caret back in it.
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const selectReportsType = (t: ReportsType) => {
    if (t === "golden" && !goldenReportsOnly) toggleGoldenReports();
    if (t === "pump" && !pumpReportsOnly) togglePumpReports();
  };

  /* Pinned rank + token columns only turn opaque while the table actually scrolls sideways. */
  const pinStyle = {
    "--rx-pin-bg": hasHorizontalOverflow ? "#0C0C0C" : "transparent",
    "--rx-pin-bg-hover": hasHorizontalOverflow ? "#14110C" : "transparent",
    "--rx-pin-head-bg": hasHorizontalOverflow ? "#0C0C0C" : "transparent",
    "--rx-pin-shadow": hasHorizontalOverflow
      ? "inset -1px 0 0 var(--rx-line), 10px 0 14px -12px rgba(0,0,0,.9)"
      : "none",
  } as CSSProperties;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <GoldenReportsTooltipPortal
        open={goldenReportsInfoOpen}
        tooltipId={goldenReportsTooltipId}
        imageButtonDesktopRef={goldenReportImageBtnDesktopRef}
        imageButtonMobileRef={goldenReportImageBtnMobileRef}
        pillAlignDesktopRef={goldenReportsPillDesktopRef}
        pillAlignMobileRef={goldenReportsPillMobileRef}
      />
      <GoldenReportsTooltipPortal
        open={pumpReportsInfoOpen}
        tooltipId={pumpReportsTooltipId}
        imageButtonDesktopRef={pumpReportImageBtnDesktopRef}
        imageButtonMobileRef={pumpReportImageBtnMobileRef}
        pillAlignDesktopRef={pumpReportsPillDesktopRef}
        pillAlignMobileRef={pumpReportsPillMobileRef}
        infoText={PUMP_REPORTS_INFO_TEXT}
        desktopPlacement="right"
      />


      <div
        ref={frameRef}
        className="rexscreener-trending-table-frame relative flex min-h-0 flex-1 flex-col overflow-hidden touch-manipulation md:mx-[var(--rx-gutter)]"
        style={pinStyle}
      >
        {/* Loaders and messages cover the table only: from the toolbar's bottom (--rx-list-top) down */}
        {isPageLoading &&
          !goldenReportsOnly &&
          !pumpReportsOnly &&
          !deepLinkBlocksTrendingLoaders && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[var(--rx-list-top,0px)] z-20">
              <PageLoaderOverlay />
            </div>
          )}

        {pendingChartToken && (
          <div className="absolute inset-x-0 bottom-0 top-[var(--rx-list-top,0px)] z-[19] flex items-center justify-center bg-[rgba(7,7,7,0.6)] backdrop-blur-[2px]">
            <div className="flex items-center gap-3 text-sm text-rx-text-2" role="status">
              <span className="rx-spin text-rx-gold" aria-hidden />
              <span>Loading chart…</span>
            </div>
          </div>
        )}

        {deepLinkTableOverlay !== null && !suppressDeepLinkTableOverlay && (
          <div className="absolute inset-x-0 bottom-0 top-[var(--rx-list-top,0px)] z-[18] flex items-center justify-center bg-[rgba(7,7,7,0.6)] backdrop-blur-[2px]">
            {deepLinkTableOverlay === "loading" && (
              <div className="flex items-center gap-3 text-sm text-rx-text-2" role="status">
                <span className="rx-spin text-rx-gold" aria-hidden />
                <span>Loading token…</span>
              </div>
            )}
            {deepLinkTableOverlay === "not-found" && (
              <div className="flex flex-col items-center gap-4 px-4 text-center">
                <p className="text-[15px] text-rx-text">
                  We couldn&apos;t load this token from the URL.
                </p>
                <button
                  type="button"
                  onClick={() => onScreenerChainNavigate(screenerChain)}
                  className="rx-btn rx-btn--secondary rx-btn--s"
                >
                  Back to screener
                </button>
              </div>
            )}
          </div>
        )}

        {showCenteredOverlay && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[var(--rx-list-top,0px)] z-20 flex items-center justify-center">
            <div className="pointer-events-auto text-sm text-rx-text-2">
              {goldenReportsOnly && goldenTableStillLoading && (
                <div className="flex items-center gap-3" role="status">
                  <span className="rx-spin text-rx-gold" aria-hidden />
                  <span>Loading Golden Reports…</span>
                </div>
              )}
              {goldenReportsOnly && goldenScreenerError && (
                <div className="flex flex-col items-center gap-3 px-4 text-center">
                  <span className="text-rx-down">
                    {(goldenScreenerErr as Error)?.message ?? "Failed to load"}
                  </span>
                  <button
                    type="button"
                    onClick={() => refetchGoldenScreener()}
                    className="rx-btn rx-btn--secondary rx-btn--s"
                  >
                    Retry
                  </button>
                </div>
              )}
              {pumpReportsOnly && pumpTableStillLoading && (
                <div className="flex items-center gap-3" role="status">
                  <span className="rx-spin text-rx-gold" aria-hidden />
                  <span>Loading Pump Reports…</span>
                </div>
              )}
              {pumpReportsOnly && pumpScreenerError && (
                <div className="flex flex-col items-center gap-3 px-4 text-center">
                  <span className="text-rx-down">
                    {(pumpScreenerErr as Error)?.message ?? "Failed to load"}
                  </span>
                  <button
                    type="button"
                    onClick={() => refetchPumpScreener()}
                    className="rx-btn rx-btn--secondary rx-btn--s"
                  >
                    Retry
                  </button>
                </div>
              )}
              {!goldenReportsOnly && !pumpReportsOnly && isLoading && rows.length === 0 && (
                <div className="flex items-center gap-3" role="status">
                  <span className="rx-spin text-rx-gold" aria-hidden />
                  <span>Loading trending tokens…</span>
                </div>
              )}
              {!goldenReportsOnly && !pumpReportsOnly && listFailed && (
                <div className="flex flex-col items-center gap-3 px-4 text-center sm:flex-row">
                  <span className="text-rx-down">
                    Failed to load. {(error as Error)?.message ?? ""}
                  </span>
                  <button
                    onClick={() => refetch()}
                    className="rx-btn rx-btn--secondary rx-btn--s"
                  >
                    Retry
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Desktop: synced horizontal scrollbar; hidden on small viewports to avoid iOS dual-scroll fights */}
        <div
          ref={topScrollRef}
          className={`custom-hscroll-top z-10 hidden shrink-0 overflow-x-auto overflow-y-hidden bg-black/0 ${
            hasHorizontalOverflow ? "lg:block lg:h-4" : "lg:hidden"
          } ${
            ready ? "" : "pointer-events-none opacity-80"
          }`}
          onScroll={onTopScroll}
          aria-hidden="true"
          style={{
            scrollbarGutter: "stable both-edges" as CSSProperties["scrollbarGutter"],
            WebkitOverflowScrolling: "touch",
            overscrollBehavior: "contain",
            touchAction: "pan-x",
          }}
        >
          <div style={{ width: ghostWidth, height: 1 }} />
        </div>

        {/* Vertical scroll (outer) + horizontal scroll (inner) — smoother on iOS than one biaxial layer */}
        <div
          ref={mainScrollRef}
          className="rexscreener-trending-main-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden hide-vert-scroll touch-manipulation"
          style={{
            WebkitOverflowScrolling: "touch",
            overscrollBehaviorY: "contain",
          }}
        >
          {/* Page head and toolbar scroll away with the rows (design/screener.html: the whole page
              scrolls); the column header below stays pinned. */}
          {reportsMode ? (
            <ReportsPageHead
              type={goldenReportsOnly ? "golden" : "pump"}
              listHref={hrefForScreenerChain(screenerChain)}
              onBackToList={leaveReports}
            />
          ) : (
            <ScreenerPageHead chain={screenerChain} />
          )}

          {/* Toolbar: search + Golden/Pump on the left, count + chain switcher on the right */}
          <div
            ref={toolbarRef}
            data-rx-list-toolbar
            className="mx-0 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-rx-line-strong pb-3 pt-4 md:pt-[22px]"
          >
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2.5 md:w-auto">
              {/* Golden / Pump Reports: the same box filters the open list in place instead of
                  running a screener search (which would leave the view). */}
              <TokenSearchBar
                key={`${reportsMode ? "reports" : "screener"}-${searchBarKey}`}
                mode={reportsMode ? "filter" : "search"}
                onSearch={handleSearch}
                onClear={reportsMode ? () => setReportsFilter("") : handleClearSearch}
                onValueChange={reportsMode ? setReportsFilter : undefined}
                // the token preview under the box opens a token like a click on its row
                onPreviewPick={reportsMode ? undefined : handleOpenChart}
                defaultValue={reportsMode ? reportsFilter : ""}
                placeholder={
                  reportsMode
                    ? "Search by name, ticker or CA"
                    : "Filter by name or ticker"
                }
                label={
                  reportsMode
                    ? `Search ${goldenReportsOnly ? "Golden" : "Pump"} Reports by name, ticker or contract address`
                    : "Search tokens by name, ticker or contract address"
                }
                inputRef={searchInputRef}
                // the list's pages, count and timeframe share this line: a slimmer box on small laptops
                className={clsx(
                  "md:flex-none min-[1536px]:w-[300px]",
                  reportsMode ? "md:w-[270px]" : "md:w-[195px] min-[1400px]:w-[270px]",
                )}
              />
              <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto">
                <ReportShortcut
                  variant="golden"
                  active={goldenReportsOnly}
                  pillRef={goldenReportsPillDesktopRef}
                  buttonRef={goldenReportImageBtnDesktopRef}
                  onPointerDown={handleGoldenButtonPointerDown}
                  onClick={handleGoldenButtonClick}
                  onPointerMove={(e) =>
                    setGoldenInfoOpenFromPointer(
                      e.clientX,
                      e.currentTarget,
                      setGoldenReportsInfoOpen,
                    )
                  }
                  onPointerLeave={() => setGoldenReportsInfoOpen(false)}
                  describedBy={
                    goldenReportsInfoOpen ? goldenReportsTooltipId : undefined
                  }
                />
                <ReportShortcut
                  variant="pump"
                  active={pumpReportsOnly}
                  pillRef={pumpReportsPillDesktopRef}
                  buttonRef={pumpReportImageBtnDesktopRef}
                  onPointerDown={handlePumpButtonPointerDown}
                  onClick={handlePumpButtonClick}
                  onPointerMove={(e) =>
                    setGoldenInfoOpenFromPointer(
                      e.clientX,
                      e.currentTarget,
                      setPumpReportsInfoOpen,
                    )
                  }
                  onPointerLeave={() => setPumpReportsInfoOpen(false)}
                  describedBy={
                    pumpReportsInfoOpen ? pumpReportsTooltipId : undefined
                  }
                />
              </div>
            </div>

            <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 md:ml-auto md:w-auto">
              {/* 25 / 50 per page and Previous / Next (owner request), for lists longer than a page */}
              {reportsMode || !tableCountLabel || !(hasPrev || hasNext || pageSize !== SCREENER_PAGE_SIZES[0]) ? null : (
                <ToolbarPager
                  page={pageIndex}
                  pageSize={pageSize}
                  totalPages={totalPages}
                  hasPrev={hasPrev}
                  hasNext={hasNext}
                  busy={isPageLoading}
                  onPage={(n) => {
                    setPageIndex(n);
                    scrollToTableTop();
                  }}
                  onSize={(n) => {
                    setPageSize(n);
                    scrollToTableTop();
                  }}
                />
              )}
              {tableCountLabel ? (
                <div className="rx-num shrink-0 whitespace-nowrap pl-2.5 text-[13px] text-rx-text-3 md:pl-0" aria-live="polite">
                  {tableTotalLabel ? (
                    <>
                      <span aria-hidden="true">
                        {displayRows.length.toLocaleString("en-US")}/{tableTotalLabel} tokens
                      </span>
                      <span className="sr-only">
                        {displayRows.length.toLocaleString("en-US")} of {tableTotalLabel} tokens
                      </span>
                    </>
                  ) : (
                    tableCountLabel
                  )}
                </div>
              ) : null}
              {/* Timeframe (design/screener.html): no chain buttons here, RaptorX lists Base only */}
              {reportsMode ? null : <TimeframeSeg value={frame} onChange={setFrame} />}
            </div>
          </div>
          {reportsMode ? (
            <ReportsViewHead
              type={goldenReportsOnly ? "golden" : "pump"}
              goldenCount={goldenTabCount}
              pumpCount={pumpTabCount}
              onSelectType={selectReportsType}
              layout={reportsLayout}
              onLayout={chooseReportsLayout}
              countLabel={reportsCountLabel}
              sort={reportsSort}
              onSort={onReportsSort}
              panelId={reportsPanelId}
            />
          ) : null}

          {/* Column header: the list only (cards carry their own labels; hidden with no matches).
              It stays put while the rows scroll, including on phones, so the column names stay in view. */}
          <div
            className="sticky top-0 z-40 overflow-hidden bg-[rgba(9,9,9,0.92)] backdrop-blur-md"
            hidden={showReportCards || reportsNoMatch}
          >
            <div
              ref={headerContentRef}
              className="will-change-transform"
              style={{
                width: ghostWidth,
                transform: "translateX(0px)",
              }}
            >
              {/* Golden / Pump: the headers drive the view's own sort (same state as its sort control) */}
              <TableHeader
                sortField={
                  reportsMode
                    ? reportsSort.key === "move" || reportsSort.key === "newest"
                      ? null
                      : reportsSort.key
                    : sortField
                }
                sortDirection={reportsMode ? reportsSort.dir : sortDirection}
                onSort={reportsMode ? onReportsSort : onSort}
                frame={reportsMode ? "24h" : frame}
              />
            </div>
          </div>

          {/* Do not set touch-action: pan-x here — iOS will not bubble vertical pans to the outer scroller */}
          <div
            ref={horizScrollRef}
            // overflow-y hidden (beside overflow-x it can't be visible, only auto): nothing to scroll up or
            // down in here, the finger goes to the list
            className={`min-w-0 w-full overflow-x-auto overflow-y-hidden gold-hscroll${hasHorizontalOverflow ? " has-top-hscroll" : ""}`}
            onScroll={onHorizScroll}
            style={{
              WebkitOverflowScrolling: "touch",
              overscrollBehaviorX: "contain",
            }}
          >
            <div
              ref={contentRef}
              className="w-full align-top"
              {...(reportsMode
                ? {
                    role: "tabpanel",
                    id: reportsPanelId,
                    "aria-labelledby": `${reportsPanelId}-tab-${goldenReportsOnly ? "golden" : "pump"}`,
                  }
                : {})}
            >
              {!goldenReportsOnly &&
                !pumpReportsOnly &&
                !isLoading &&
                !isError &&
                displayRows.length === 0 && (
                  <TableEmptyState
                    title="No tokens found"
                    body={
                      isSearchMode
                        ? "Check the ticker, or paste the full contract address."
                        : "Nothing is trending on this chain right now."
                    }
                  />
                )}

              {goldenReportsOnly &&
                goldenFetchSettled &&
                !goldenTableStillLoading &&
                !goldenScreenerError &&
                !goldenMetadataGap &&
                goldenRegistryCount === 0 && (
                  <TableEmptyState title="No Golden Report projects yet." />
                )}

              {goldenReportsOnly && goldenMetadataGap && (
                <TableEmptyState title="Couldn't load market data for Golden Reports.">
                  <button
                    type="button"
                    onClick={() => refetchGoldenScreener()}
                    className="rx-btn rx-btn--secondary rx-btn--s"
                  >
                    Retry
                  </button>
                </TableEmptyState>
              )}

              {pumpReportsOnly &&
                pumpFetchSettled &&
                !pumpTableStillLoading &&
                !pumpScreenerError &&
                !pumpMetadataGap &&
                pumpRegistryCount === 0 && (
                  <TableEmptyState title="No Pump Report projects yet." />
                )}

              {pumpReportsOnly && pumpMetadataGap && (
                <TableEmptyState title="Couldn't load market data for Pump Reports.">
                  <button
                    type="button"
                    onClick={() => refetchPumpScreener()}
                    className="rx-btn rx-btn--secondary rx-btn--s"
                  >
                    Retry
                  </button>
                </TableEmptyState>
              )}

              {reportsNoMatch &&
              (goldenReportsOnly
                ? !goldenTableStillLoading && !goldenScreenerError
                : !pumpTableStillLoading && !pumpScreenerError) ? (
                <ReportsNoMatch onClear={clearReportsSearch} />
              ) : null}

              {(goldenReportsOnly
                ? !goldenTableStillLoading && !goldenScreenerError
                : pumpReportsOnly
                  ? !pumpTableStillLoading && !pumpScreenerError
                  : !isLoading && !listFailed) &&
                displayRows.length > 0 &&
                showReportCards && (
                  <LiveCards
                    items={displayRows}
                    keyOf={liveRowKey}
                    priceOf={liveRowPrice}
                    tick={liveTicks.market}
                    moves={priceMoves}
                    hold={pendingChartToken != null}
                    resetKey={[goldenReportsOnly ? "golden" : "pump", reportsSort.key, reportsSort.dir, reportsQuery].join("|")}
                    scrollRef={mainScrollRef}
                    className="rx-rp-grid"
                    aria-label={goldenReportsOnly ? "Golden Reports" : "Pump Reports"}
                  >
                    {(t, i) => {
                      const sk = trendSparklineCacheKey(t);
                      return (
                        <TableRow
                          layout="card"
                          cardKind={goldenReportsOnly ? "golden" : "pump"}
                          token={t}
                          rank={t._rank ?? i + 1}
                          onOpenChart={handleOpenChart}
                          currentUserId={currentUserId}
                          isAdmin={isAdmin}
                          index={i}
                          showChainBadge
                          liveTicks={rowTicks?.get(liveRowKey(t, i)) ?? liveTicks}
                          sparkPoints={sk ? liveSpark.get(sk)?.points : undefined}
                          sparkVersion={sk ? liveSpark.get(sk)?.v : undefined}
                          sparklinesFetching={sparklinesFetching}
                          useGoldenGenerateArt={goldenReportsOnly}
                          usePumpGenerateArt={pumpReportsOnly}
                          showTrade={pumpReportsOnly}
                          ageLoading={
                            (goldenAgesLoading || pumpAgesLoading) &&
                            !hasUsableTokenCreatedAt(t.createdAt)
                          }
                          marketLoading={false}
                        />
                      );
                    }}
                  </LiveCards>
                )}

              {(goldenReportsOnly
                ? !goldenTableStillLoading && !goldenScreenerError
                : pumpReportsOnly
                  ? !pumpTableStillLoading && !pumpScreenerError
                  : !isLoading && !listFailed) &&
                displayRows.length > 0 &&
                !showReportCards && (
                /* The list flows top to bottom (#1, #2, #3 …) and its rows change places with their price
                   (LiveRows.tsx); the Golden / Pump lists too (owner, 2026-12-02). */
                <LiveRows
                  items={displayRows}
                  keyOf={liveRowKey}
                  priceOf={liveRowPrice}
                  tick={liveTicks.market}
                  flow
                  moves={priceMoves}
                  hold={pendingChartToken != null || deepLinkTableOverlay !== null || isPageLoading}
                  resetKey={[
                    reportsMode
                      ? [goldenReportsOnly ? "golden" : "pump", reportsSort.key, reportsSort.dir, reportsQuery].join(":")
                      : "list",
                    screenerChain,
                    pageIndex,
                    pageSize,
                    sortField,
                    sortDirection,
                    frame,
                    isSearchMode ? searchQuery : "",
                  ].join("|")}
                  scrollRef={mainScrollRef}
                  extraScrollRefs={[horizScrollRef, topScrollRef]}
                >
                  {(t, i) => {
                    const sk = trendSparklineCacheKey(t);
                    const spark = sk ? liveSpark.get(sk) : undefined;
                    const registryKey = goldenRegistryKeyFromTrendingToken(t);
                    const useGoldenGenerateArt =
                      goldenReportsOnly ||
                      (registryKey != null &&
                        goldenProjectKeySet.has(registryKey));
                    const usePumpGenerateArt =
                      !useGoldenGenerateArt &&
                      (pumpReportsOnly ||
                        (registryKey != null &&
                          pumpProjectKeySet.has(registryKey)));
                    return (
                      <TableRow
                        token={t}
                        frame={reportsMode ? "24h" : frame}
                        rank={
                          // the place it is at now: rows change places with their price
                          priceMoves
                            ? (reportsMode ? 0 : (pageIndex - 1) * pageSize) + i + 1
                            : (t._rank ?? (pageIndex - 1) * pageSize + i + 1)
                        }
                        liveTicks={rowTicks?.get(liveRowKey(t, i)) ?? liveTicks}
                        onOpenChart={handleOpenChart}
                        currentUserId={currentUserId}
                        isAdmin={isAdmin}
                        index={i}
                        showChainBadge={
                          goldenReportsOnly ||
                          pumpReportsOnly ||
                          screenerChain === "all"
                        }
                        sparkPoints={spark?.points}
                        sparkVersion={spark?.v}
                        sparklinesFetching={sparklinesFetching}
                        useGoldenGenerateArt={useGoldenGenerateArt}
                        usePumpGenerateArt={usePumpGenerateArt}
                        showTrade={pumpReportsOnly}
                        ageLoading={
                          (goldenAgesLoading || pumpAgesLoading) &&
                          !hasUsableTokenCreatedAt(t.createdAt)
                        }
                        marketLoading={
                          !goldenReportsOnly &&
                          !pumpReportsOnly &&
                          !marketOverlayReady &&
                          !t.pairAddress
                        }
                      />
                    );
                  }}
                </LiveRows>
              )}
            </div>
          </div>

          {/* Pager (shared .rx-pgr) at the end of the list, scrolling with it like the design's page;
              hidden when everything fits on one page. */}
          {!goldenReportsOnly && !pumpReportsOnly && displayRows.length > 0 ? (
            <div className="px-[var(--rx-gutter)] py-2.5 md:px-0 md:pb-0">
              <ScreenerPager
                page={pageIndex}
                pageSize={pageSize}
                total={
                  typeof totalPages === "number"
                    ? totalPages > 1
                      ? totalPages * pageSize
                      : displayRows.length
                    : undefined
                }
                totalPages={totalPages}
                hasPrev={hasPrev}
                hasNext={hasNext}
                onPage={(n) => {
                  setPageIndex(n);
                  scrollToTableTop();
                }}
                onSize={(n) => {
                  setPageSize(n);
                  scrollToTableTop();
                }}
              />
            </div>
          ) : null}
          {/* Room for the floating Ask Claw pill below the end of the list (ask-claw.css), so the
              pager's Next button isn't under it when scrolled to the bottom */}
          <div aria-hidden="true" className="rx-claw-room" />
        </div>
      </div>

      {/* Golden / Pump: the count lives in the view head, next to the sort. */}
    </div>
  );
}
