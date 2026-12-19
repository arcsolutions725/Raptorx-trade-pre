/* eslint-disable @next/next/no-img-element */
"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import copy from "copy-to-clipboard";
import type { ProjectSocialLinks } from "@/lib/api/projectSocials";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { TOKEN_CHAIN_META, type TokenChain } from "@/lib/tokenChain";
import {
  WHATS_NEW_CACHE_KEY,
  hrefForExchange,
  hrefForWhatsNew,
} from "@/lib/appRoutes";
import { QuickBuy } from "@/components/trading/QuickBuy";
import { markClawV5Prefill, markClawV5ScrollToInput } from "@/lib/clawV5/scrollIntent";
import {
  IconCheck,
  IconCopy,
  IconExt,
  WhatsNewContent,
  whatsNewSubtitle,
  type WhatsNewResult,
} from "./WhatsNewContent";
import "@/styles/pages/reports.css";

// The mini-report body lives in WhatsNewContent (shared with the Exchange page's What's New column)
export type { WhatsNewParagraph, WhatsNewResult } from "./WhatsNewContent";

/**
 * The "Trade <SYM>" card (design b7fb8bb): 1-click buy right in the popup (owner, 2026-12-02), and "Other
 * amount", which opens the screener panel's Exchange with this token (no second swap form in the popup).
 */
export type WhatsNewTrade = {
  symbol: string;
  name?: string | null;
  logo?: string | null;
  chain?: TokenChain | null;
  /** Contract address, so "Full Exchange" opens the Exchange page with this token selected.
   *  The popup falls back to its facts' / mini-report's contract. */
  address?: string | null;
  /** "Other amount": open the screener's Exchange with this token selected. The popup closes itself. */
  onTrade: () => void;
  /** "Full Exchange" link. Default: the Exchange page (design exchange.html?to=…) with this token. */
  onFullExchange?: () => void;
};

/** Market numbers for the "Key facts" card (design whats-new.html rail). Only values main already has. */
export type WhatsNewFacts = {
  priceUsd?: number | null;
  change24h?: number | null;
  marketCap?: number | null;
  volume24h?: number | null;
  liquidityUsd?: number | null;
  /** Pair creation time (ms). */
  createdAt?: number | null;
  contract?: string | null;
};

/**
 * "Open chart" (design report.html / whats-new.html actions card): the token's RexScreener page.
 * `onOpen` handles the click on the same page instead (e.g. closes the panel that covers the
 * chart) and returns true when it did; otherwise the link navigates.
 */
export type TokenChartAction = { href: string; onOpen?: () => boolean };

/** Actions card in the popup (design whats-new.html): Ask Claw about SYM · Open chart · Full Report. */
export type WhatsNewActions = {
  chart?: TokenChartAction | null;
  /** Open (or go back to) this token's Full Report. The popup closes itself. */
  onFullReport?: (() => void) | null;
  /** "Ask Claw about SYM" shows whenever the ticker is known; set to hide it. */
  hideAskClaw?: boolean;
};

/** One of the viewer's own saved reports (design "Recently generated" card). */
export type RecentReport = { id: string; title: string; detail: string | null };

export type RecentReports = {
  items: RecentReport[];
  /** Open that report. The popup closes itself. */
  onOpen: (id: string) => void;
  onViewHistory?: (() => void) | null;
};

type Props = {
  open: boolean;
  onClose: () => void;
  loading?: boolean;
  error?: string | null;
  result: WhatsNewResult | null;
  fallbackLinks?: ProjectSocialLinks | null;
  imageUrl?: string | null;
  /** Ticker for the title while the mini-report loads. */
  symbol?: string | null;
  /** Trade card: shown when the popup is about a tradable token. */
  trade?: WhatsNewTrade | null;
  /** Key facts card (price, 24h, market cap, volume, liquidity, age, contract). */
  facts?: WhatsNewFacts | null;
  /** Actions card: Ask Claw (by default), Open chart and Full Report when the caller can do them. */
  actions?: WhatsNewActions | null;
  /** "Recently generated": the viewer's other saved reports, when the caller has them. */
  recent?: RecentReports | null;
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function fmtUsdCompact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtPrice(n: number): string {
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(3)}`;
}

/** Compact age from a timestamp: "5h", "3d", "11mo", "2y". */
function fmtAge(ms: number): string {
  const sec = Math.max(0, (Date.now() - ms) / 1000);
  const h = sec / 3600;
  if (h < 1) return `${Math.max(1, Math.floor(sec / 60))}m`;
  if (h < 24) return `${Math.floor(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.floor(d)}d`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}

export function hasFacts(f?: WhatsNewFacts | null): f is WhatsNewFacts {
  if (!f) return false;
  return (
    [f.priceUsd, f.change24h, f.marketCap, f.volume24h, f.liquidityUsd, f.createdAt].some(isNum) ||
    !!f.contract
  );
}

function monogramBackground(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 38% 34%)`;
}

/** Token avatar: logo when it loads, else initials on a stable muted hue. */
function TokenAvatar({
  src,
  symbol,
  className,
  chain,
}: {
  src?: string | null;
  symbol: string;
  className?: string;
  chain?: TokenChain | null;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const show = !!src && !failed;
  return (
    <span
      className={`rx-avatar rx-avatar--token ${className ?? ""}`}
      style={{ background: show ? "var(--rx-surface-3)" : monogramBackground(symbol || "?") }}
    >
      {show ? (
        <img className="rx-avatar__img" src={src!} alt="" onError={() => setFailed(true)} />
      ) : (
        <small aria-hidden="true">{(symbol || "?").slice(0, 2).toUpperCase()}</small>
      )}
      {chain ? (
        <span className="rx-avatar__chain overflow-hidden bg-rx-surface-3" title={TOKEN_CHAIN_META[chain].label}>
          <img src={TOKEN_CHAIN_META[chain].src} alt="" className="block size-full object-cover" />
        </span>
      ) : null}
    </span>
  );
}

const IconClose = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 5l14 14M19 5L5 19" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);
const IconExpand = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
/** "Trade <SYM>" card: the token, the 1-click buy amounts and the small Full Exchange link. */
export function WhatsNewTradeCard({
  trade,
  onClose,
  className = "",
}: {
  trade: WhatsNewTrade;
  onClose: () => void;
  className?: string;
}) {
  const titleId = useId();
  const sym = trade.symbol.replace(/^\$/, "").toUpperCase();
  const chain = trade.chain ?? null;
  const sub = [trade.name && trade.name !== sym ? trade.name : null, chain ? TOKEN_CHAIN_META[chain].label : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className={`rx-raised rx-wn-trade ${className}`} aria-labelledby={titleId}>
      <div className="rx-wn-trade__head">
        <h3 id={titleId}>Trade {sym}</h3>
        {/* design report.html .rail-trade__ex: the Exchange page with this token (exchange.html?to=…) */}
        <Link
          className="rx-wn-trade__ex"
          href={hrefForExchange({ to: trade.address })}
          onClick={(e) => {
            if (trade.onFullExchange) {
              e.preventDefault();
              trade.onFullExchange();
            }
            onClose();
          }}
        >
          Full Exchange
          <IconExt />
        </Link>
      </div>
      <div className="rx-well rx-wn-trade__tok">
        <TokenAvatar src={trade.logo || dexScreenerTokenImageUrl("base", trade.address)} symbol={sym} chain={chain} />
        <span>
          <b>{sym}</b>
          {sub ? <small>{sub}</small> : null}
        </span>
      </div>
      <QuickBuy
        tokenAddress={trade.address}
        symbol={sym}
        onCustom={() => {
          trade.onTrade();
          onClose();
        }}
      />
    </section>
  );
}

/** "Key facts" card (design whats-new.html .rail-card .facts). */
export function WhatsNewFactsCard({ facts, className = "" }: { facts: WhatsNewFacts; className?: string }) {
  const titleId = useId();
  const [copied, setCopied] = useState(false);
  const rows: { label: string; value: string; tone?: "up" | "down" }[] = [];
  if (isNum(facts.priceUsd)) rows.push({ label: "Price", value: fmtPrice(facts.priceUsd) });
  if (isNum(facts.change24h))
    rows.push({
      label: "24h",
      value: `${facts.change24h >= 0 ? "▲" : "▼"} ${Math.abs(facts.change24h).toFixed(2)}%`,
      tone: facts.change24h >= 0 ? "up" : "down",
    });
  if (isNum(facts.marketCap)) rows.push({ label: "Market cap", value: fmtUsdCompact(facts.marketCap) });
  if (isNum(facts.volume24h)) rows.push({ label: "Volume 24h", value: fmtUsdCompact(facts.volume24h) });
  if (isNum(facts.liquidityUsd)) rows.push({ label: "Liquidity", value: fmtUsdCompact(facts.liquidityUsd) });
  if (isNum(facts.createdAt) && facts.createdAt > 0) rows.push({ label: "Age", value: fmtAge(facts.createdAt) });
  const ca = facts.contract?.trim() || "";

  return (
    <section className={`rx-raised rx-wn-facts ${className}`} aria-labelledby={titleId}>
      <h3 id={titleId}>Key facts</h3>
      <dl>
        {rows.map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd className={r.tone ? `is-${r.tone}` : undefined}>{r.value}</dd>
          </div>
        ))}
        {ca ? (
          <div>
            <dt>Contract</dt>
            <dd>
              <span title={ca}>{ca.length > 12 ? `${ca.slice(0, 6)}…${ca.slice(-4)}` : ca}</span>
              <button
                type="button"
                className="rx-wn-facts__copy"
                onClick={() => {
                  copy(ca);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}
                aria-label={copied ? "Contract address copied" : "Copy contract address"}
                title={copied ? "Copied" : "Copy contract address"}
              >
                {copied ? <IconCheck /> : <IconCopy />}
              </button>
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

const IconTrend = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 17l6-6 4 4 8-8M15 7h6v6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Actions card (design report.html / whats-new.html .rail-actions): "Ask Claw about SYM" opens
 * Claw AI 5.0 (same as the header's link), then whichever of Open chart / What's New / Full
 * Report the caller can do. `onAction` runs after a click (the popup closes itself).
 */
export function TokenActionsCard({
  symbol,
  askClaw = true,
  chart = null,
  onWhatsNew = null,
  whatsNewBusy = false,
  onFullReport = null,
  onAction,
  className = "",
}: {
  symbol?: string | null;
  askClaw?: boolean;
  chart?: TokenChartAction | null;
  onWhatsNew?: (() => void) | null;
  whatsNewBusy?: boolean;
  onFullReport?: (() => void) | null;
  onAction?: () => void;
  className?: string;
}) {
  const sym = (symbol || "").replace(/^\$/, "").trim().toUpperCase();
  const showClaw = askClaw && !!sym;
  if (!showClaw && !chart && !onWhatsNew && !onFullReport) return null;
  return (
    <section className={`rx-raised rx-wn-actions ${className}`} aria-label="Actions">
      {showClaw ? (
        <Link
          className="rx-btn rx-btn--claw"
          href="/claw-v5"
          onClick={() => {
            markClawV5ScrollToInput();
            markClawV5Prefill(`What's the outlook for $${sym}? Price action, liquidity, holders and the main risks.`);
            onAction?.();
          }}
        >
          <img className="claw-ico" src="/images/claw-logo-96.webp" alt="" width={18} height={18} />
          <span>Ask Claw about {sym}</span>
        </Link>
      ) : null}
      {chart ? (
        <a
          className="rx-btn rx-btn--secondary"
          href={chart.href}
          onClick={(e) => {
            if (chart.onOpen?.()) e.preventDefault();
            onAction?.();
          }}
        >
          <IconTrend />
          Open chart
        </a>
      ) : null}
      {onWhatsNew ? (
        <button type="button" className="rx-btn rx-btn--news" onClick={onWhatsNew} disabled={whatsNewBusy}>
          {whatsNewBusy ? (
            <span className="rx-spin" aria-hidden="true" />
          ) : (
            <img className="rx-emo rx-emo--hand" src="/images/whats-new/hand.webp" alt="" width={18} height={14} />
          )}
          What&apos;s New
        </button>
      ) : null}
      {onFullReport ? (
        <button
          type="button"
          className="rx-btn rx-btn--report"
          onClick={() => {
            onFullReport();
            onAction?.();
          }}
        >
          <img className="rx-emo" src="/images/emoji/report.webp" alt="" width={16} height={16} />
          Full Report
        </button>
      ) : null}
    </section>
  );
}

/** "Recently generated" (design .rail-card .hist): the viewer's other saved reports + report history. */
export function RecentReportsCard({
  recent,
  onAction,
  className = "",
}: {
  recent: RecentReports;
  onAction?: () => void;
  className?: string;
}) {
  const titleId = useId();
  if (!recent.items.length) return null;
  return (
    <section className={`rx-raised rx-wn-recent ${className}`} aria-labelledby={titleId}>
      <h3 id={titleId}>Recently generated</h3>
      <ul>
        {recent.items.map((it) => (
          <li key={it.id}>
            <button
              type="button"
              onClick={() => {
                recent.onOpen(it.id);
                onAction?.();
              }}
            >
              <b>{it.title}</b>
              {it.detail ? <span>{it.detail}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {recent.onViewHistory ? (
        <button
          type="button"
          className="rx-btn rx-btn--ghost rx-btn--s"
          onClick={() => {
            recent.onViewHistory?.();
            onAction?.();
          }}
        >
          View report history
        </button>
      ) : null}
    </section>
  );
}

export function WhatsNewModal({
  open,
  onClose,
  loading = false,
  error = null,
  result,
  fallbackLinks = null,
  imageUrl = null,
  symbol = null,
  trade = null,
  facts = null,
  actions = null,
  recent = null,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      // keep focus inside the dialog
      const f = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input,[tabindex='0']"),
      ).filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  // the full page opens with this read (a new tab shares localStorage) instead of asking for another one
  const cacheAddress = trade?.address || facts?.contract || result?.metadata?.contractAddress || "";
  useEffect(() => {
    if (!result || !cacheAddress) return;
    try {
      localStorage.setItem(WHATS_NEW_CACHE_KEY(cacheAddress), JSON.stringify({ at: Date.now(), result }));
    } catch {
      /* storage blocked: the page asks again */
    }
  }, [result, cacheAddress]);

  useEffect(() => {
    if (!open) return;
    const lastFocus = document.activeElement as HTMLElement | null;
    document.addEventListener("keydown", onKeyDown);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prev;
      if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    };
  }, [open, onKeyDown]);

  if (!open || typeof document === "undefined") return null;

  const meta = result?.metadata;
  const ticker = (meta?.ticker || symbol || trade?.symbol || "").replace(/^\$/, "");
  const projectName = meta?.projectName || trade?.name || "";
  const logoSrc = meta?.imageUrl || imageUrl || trade?.logo || dexScreenerTokenImageUrl("base", trade?.address) || "";
  const links = meta?.links || fallbackLinks || undefined;
  const subtitle = whatsNewSubtitle(loading, result);

  const showFacts = hasFacts(facts);
  const actionsCard = (cls = "") => (
    <TokenActionsCard
      symbol={ticker}
      askClaw={!actions?.hideAskClaw}
      chart={actions?.chart ?? null}
      onFullReport={actions?.onFullReport ?? null}
      onAction={onClose}
      className={cls}
    />
  );
  const showActions = (!actions?.hideAskClaw && !!ticker) || !!actions?.chart || !!actions?.onFullReport;
  const showRecent = !!recent?.items.length;
  const hasRail = !!trade || showFacts || showActions || showRecent;
  // below 1024px (and without a rail) the cards follow the updates
  const factsInline = showFacts ? (
    <WhatsNewFactsCard facts={facts} className="rx-wn__facts-inline" />
  ) : null;
  const sideInline = (
    <>
      {factsInline}
      {showActions ? actionsCard("rx-wn__facts-inline") : null}
      {showRecent ? <RecentReportsCard recent={recent!} onAction={onClose} className="rx-wn__facts-inline" /> : null}
    </>
  );

  // "Full Exchange" opens the Exchange page on this token: the card's own address, else the popup's
  const tradeCard = trade
    ? { ...trade, address: trade.address || facts?.contract || meta?.contractAddress || null }
    : null;
  /* the expand button (design shell.js whatsnew: top right, the full page in a new tab) */
  const fullAddress = tradeCard?.address || facts?.contract || meta?.contractAddress || null;
  const fullHref = fullAddress ? hrefForWhatsNew(trade?.chain ?? "base", fullAddress) : null;

  const tradeInline = tradeCard ? (
    <WhatsNewTradeCard trade={tradeCard} onClose={onClose} className="rx-wn__trade-inline" />
  ) : null;

  return createPortal(
    <div className="rx-wn">
      <button type="button" className="rx-wn__scrim" aria-label="Close What's New" tabIndex={-1} onClick={onClose} />
      <div
        ref={dialogRef}
        className={`rx-wn__modal${hasRail ? " rx-wn__modal--rail" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="rx-wn__head">
          <div className="rx-wn__id">
            <TokenAvatar src={logoSrc} symbol={ticker || projectName || "?"} className="rx-wn__ava" />
            <div className="min-w-0">
              <h2 id={titleId}>
                <img className="rx-emo rx-emo--hand" src="/images/whats-new/hand.webp" alt="" width={20} height={16} />
                <span>What&apos;s New{ticker ? ` · ${ticker}` : ""}</span>
              </h2>
              <p>{subtitle}</p>
            </div>
          </div>
          <div className="rx-wn__acts">
            {fullHref && fullHref.startsWith("/whats-new/") ? (
              <a
                className="rx-icon-btn rx-icon-btn--s"
                href={fullHref}
                target="_blank"
                rel="noopener"
                aria-label="Open the full What's New report in a new tab"
                title="Open full report"
              >
                <IconExpand />
              </a>
            ) : null}
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              className="rx-icon-btn rx-icon-btn--s"
              aria-label="Close What's New"
            >
              <IconClose />
            </button>
          </div>
        </div>

        <div className="rx-wn__body">
          <div className="rx-wn__main">
            {/* phones and tablets: trade first, then the updates; the side cards follow them */}
            <WhatsNewContent
              loading={loading}
              error={error}
              result={result}
              ticker={ticker}
              projectName={projectName}
              links={links}
              marketFacts={facts}
              afterLead={tradeInline}
              footer={sideInline}
            />
          </div>

          {hasRail ? (
            <div className="rx-wn__rail">
              {tradeCard ? <WhatsNewTradeCard trade={tradeCard} onClose={onClose} /> : null}
              {showFacts ? <WhatsNewFactsCard facts={facts} /> : null}
              {showActions ? actionsCard() : null}
              {showRecent ? <RecentReportsCard recent={recent!} onAction={onClose} /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
