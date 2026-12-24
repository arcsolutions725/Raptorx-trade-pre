/* eslint-disable @next/next/no-img-element */
"use client";

/**
 * The full What's New page (design/whats-new.html; owner, 2026-12-02: the popup's expand button opens it, "a
 * combination of tweets and Claw AI insights"). One timeline, newest first, with a filter:
 *  - Claw AI insights: the What's New read (/api/whats-new: Claw's short takes on the top posts);
 *  - Posts on X: those top posts themselves;
 *  - Team updates: the Golden Report team's own update, when the token has one;
 *  - Market: what the token's numbers did in the last 24 hours (the token page's figures).
 * The rail is the Full Report's: Trade (1-click buy and the swap), Key facts, Actions, Recently generated.
 * The popup leaves its read in localStorage, so the page opens with it; Refresh asks for a new one.
 * Styles: styles/pages/whats-new-page.css (+ the Full Report page's report-page.css for the shell and rail).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import copy from "copy-to-clipboard";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { AskClawFab } from "@/components/ui/AskClawFab";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import {
  RecentReportsCard,
  TokenActionsCard,
  WhatsNewFactsCard,
  hasFacts,
  type RecentReports,
  type WhatsNewFacts,
} from "@/components/ui/modal/WhatsNewModal";
import { WhatsNewLoading, type WhatsNewResult } from "@/components/ui/modal/WhatsNewContent";
import type { WhatsNewTweet } from "@/lib/api/tweetQuality";
import { useWhatsNew } from "@/hooks/useWhatsNew";
import { useReports } from "@/hooks/useReports";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { cleanReportMarkdown } from "@/lib/reportClean";
import { stripReportMarkdown, recentReportItems } from "@/app/(rexscreener)/_components/rexchat/fullReportUi";
import { renderReportInline } from "@/app/(rexscreener)/_components/rexchat/rexPilotReportMarkdown";
import { chainBadgeFor } from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";
import { REX_SCREENER_ALL_HREF, hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import {
  ACCOUNT_HUB,
  WHATS_NEW_CACHE_KEY,
  WHATS_NEW_CACHE_MS,
  hrefForTokenReport,
} from "@/lib/appRoutes";
import type { TokenChain } from "@/lib/tokenChain";
import { useNarrowReader, useReportPageToken, useReportPageUser } from "@/app/report/[chainSlug]/[tokenSlug]/_components/useReportPageData";
import { useGoldenTeamUpdate } from "@/app/report/[chainSlug]/[tokenSlug]/_components/ReportBody";
import { ReportTradeCard } from "@/app/report/[chainSlug]/[tokenSlug]/_components/ReportTradeCard";
import {
  IcoCheck,
  IcoChevR,
  IcoRefresh,
  ReportHeadLinks,
  ReportTokenAvatar,
  explorerFor,
} from "@/app/report/[chainSlug]/[tokenSlug]/_components/reportPageUi";
import "@/styles/pages/screener-side.css";
import "@/styles/pages/report-page.css";
import "@/styles/pages/whats-new-page.css";

type Kind = "insight" | "post" | "news" | "team" | "market";

type FeedItem = {
  id: string;
  kind: Kind;
  /** ms; null: no time known */
  at: number | null;
  tag: string;
  title: string;
  body: string;
  /** the gold dot of the timeline */
  key?: boolean;
  source: { label: string; href?: string; external?: boolean };
  tweet?: WhatsNewTweet;
};

const FILTERS: { key: "all" | Kind; label: string }[] = [
  { key: "all", label: "All updates" },
  { key: "insight", label: "Claw AI insights" },
  { key: "post", label: "Posts on X" },
  { key: "news", label: "News" },
  { key: "team", label: "Team updates" },
  { key: "market", label: "Market" },
];
/** Same order among updates from the same moment. */
const KIND_ORDER: Record<Kind, number> = { insight: 0, market: 1, team: 2, news: 3, post: 4 };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function usd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function count(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function timeOf(raw?: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n > 1e12 ? n : n * 1000;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? null : t;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 17, 2026" / "09:40 UTC" (design .feed__when). */
function when(ms: number): [string, string] {
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, "0");
  return [
    `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`,
  ];
}

/** What the token's numbers did over the last 24 hours, in a sentence (only figures the page has). */
function marketItem(sym: string, f: WhatsNewFacts, tokenHref: string, at: number): FeedItem | null {
  const chg = f.change24h;
  const vol = f.volume24h;
  if (!isNum(chg) && !isNum(vol)) return null;
  const title = isNum(chg)
    ? Math.abs(chg) < 0.01
      ? `${sym} held its price over 24 hours`
      : `${sym} ${chg > 0 ? "rose" : "fell"} ${Math.abs(chg).toFixed(2)}% in 24 hours`
    : `${sym} traded ${usd(vol as number)} in 24 hours`;
  const bits: string[] = [];
  if (isNum(vol)) bits.push(`Trading volume reached ${usd(vol)} in 24 hours`);
  if (isNum(f.liquidityUsd)) bits.push(`with ${usd(f.liquidityUsd)} of liquidity behind the price`);
  let body = bits.join(", ");
  if (isNum(f.marketCap)) body += `${body ? ". " : ""}Market cap stands at ${usd(f.marketCap)}`;
  return {
    id: "market",
    kind: "market",
    at,
    tag: "Market",
    title,
    body: body ? `${body}.` : "",
    key: isNum(chg) && Math.abs(chg) >= 10,
    source: { label: "RexScreener", href: tokenHref },
  };
}

/** The read the popup left, when it is recent. */
function readCached(address: string): WhatsNewResult | null {
  try {
    const raw = localStorage.getItem(WHATS_NEW_CACHE_KEY(address));
    if (!raw) return null;
    const { at, result } = JSON.parse(raw) as { at: number; result: WhatsNewResult };
    return Date.now() - at < WHATS_NEW_CACHE_MS && result ? result : null;
  } catch {
    return null;
  }
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 1500);
    return () => window.clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className="rx-btn rx-btn--ghost rx-btn--s"
      onClick={() => {
        if (copy(text)) setDone(true);
      }}
      aria-label={done ? "Update copied" : "Copy this update"}
    >
      {done ? <IcoCheck size={12} /> : (
        <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 9h11v11H9zM5 15H4V4h11v1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function FeedCard({ item }: { item: FeedItem }) {
  const t = item.tweet;
  const stamp = item.at ? when(item.at) : null;
  const copyText = t ? `${t.tweeter.name} (@${t.tweeter.username}): ${t.text}` : `${item.title}. ${item.body}`;
  return (
    <li className={`wnp-feed__item${item.key ? " is-key" : ""}`} data-kind={item.kind}>
      <time className="wnp-feed__when" dateTime={item.at ? new Date(item.at).toISOString() : undefined}>
        {stamp ? (
          <>
            {stamp[0]}
            <br />
            {stamp[1]}
          </>
        ) : null}
      </time>
      <span className="wnp-feed__dot" aria-hidden="true" />
      <article className="rx-raised wnp-feed__card">
        <div>
          <span
            className={`rx-badge ${item.kind === "team" ? "rx-badge--gold" : item.kind === "insight" ? "wnp-badge--claw" : "rx-badge--neutral"}`}
          >
            {item.kind === "insight" ? <img src="/images/claw-logo-96.webp" alt="" width={12} height={12} /> : null}
            {item.kind === "post" ? <img src="/images/whats-new/x.webp" alt="" width={11} height={11} /> : null}
            {item.tag}
          </span>
        </div>
        {t ? (
          <div className="wnp-by">
            {t.tweeter.publicImageUrl ? <img src={t.tweeter.publicImageUrl} alt="" loading="lazy" /> : null}
            <b>{t.tweeter.name || `@${t.tweeter.username}`}</b>
            {t.tweeter.username ? <span>@{t.tweeter.username}</span> : null}
            {t.tweeter.followers > 0 ? <span>· {count(t.tweeter.followers)} followers</span> : null}
          </div>
        ) : (
          <h3>{item.title}</h3>
        )}
        {item.body ? <p className={t ? "wnp-feed__tweet" : undefined}>{t ? item.body : renderReportInline(item.body)}</p> : null}
        {t ? (
          <div className="wnp-feed__stats rx-num">
            <span aria-label={`${t.likeCount} likes`}>♥ {count(t.likeCount)}</span>
            <span aria-label={`${t.retweetCount} reposts`}>⟲ {count(t.retweetCount)}</span>
            {t.viewCount > 0 ? <span aria-label={`${t.viewCount} views`}>◉ {count(t.viewCount)}</span> : null}
          </div>
        ) : null}
        <div className="wnp-feed__foot">
          <span>
            Source:{" "}
            {item.source.href ? (
              item.source.external ? (
                <a href={item.source.href} target="_blank" rel="noopener noreferrer">
                  {item.source.label}
                </a>
              ) : (
                <Link href={item.source.href}>{item.source.label}</Link>
              )
            ) : (
              <b>{item.source.label}</b>
            )}
          </span>
          <CopyButton text={copyText} />
        </div>
      </article>
    </li>
  );
}

export default function WhatsNewPageView({ chain, address }: { chain: TokenChain; address: string }) {
  const router = useRouter();
  const { login } = usePrivy();
  const { isAuthenticated: phantomAuth } = usePhantomConnect();
  const { authReady, authenticated, userId, userLoading } = useReportPageUser();
  const token = useReportPageToken(chain, address);
  const sym = token.symbol;
  const tokenHref = hrefForScreenerToken(chain, address);
  const reportHref = hrefForTokenReport(chain, address);
  /** The Full Report buttons: the report is made straight away when there is none yet. */
  const reportGenHref = hrefForTokenReport(chain, address, { generate: true });
  const golden = useGoldenTeamUpdate(address, chain);

  /* the What's New read: the popup's, else a new one */
  const wn = useWhatsNew(userId);
  const [cached, setCached] = useState<WhatsNewResult | null>(null);
  useEffect(() => {
    setCached(readCached(address));
  }, [address]);
  const askedRef = useRef(false);
  const { fetchWhatsNew } = wn;
  const ask = useCallback(() => {
    if (!userId || !sym) return;
    setCached(null);
    fetchWhatsNew({
      contractAddress: address,
      ticker: sym,
      projectName: token.name ?? undefined,
      chain,
      imageUrl: token.logo ?? undefined,
    }).catch(() => undefined);
  }, [userId, sym, address, token.name, token.logo, chain, fetchWhatsNew]);
  useEffect(() => {
    if (askedRef.current || !userId || !sym || cached) return;
    askedRef.current = true;
    ask();
  }, [userId, sym, cached, ask]);
  const result = wn.result ?? cached;
  const signedOut = authReady && !authenticated;

  /* the timeline */
  const items = useMemo(() => {
    const out: FeedItem[] = [];
    const s = sym ?? "This token";
    // as of the read, so Claw's take on it comes first
    const m = marketItem(s, token.facts, tokenHref, timeOf(result?.metadata?.generatedAt) ?? Date.now());
    if (m) out.push(m);
    if (result) {
      const at = timeOf(result.metadata?.generatedAt) ?? Date.now();
      const paras = result.paragraphs?.length
        ? result.paragraphs
        : result.summary
          ? [{ title: "What's happening", body: result.summary }]
          : [];
      paras.forEach((p, i) =>
        out.push({
          id: `insight-${i}`,
          kind: "insight",
          at,
          tag: "Claw AI",
          title: p.title.replace(/\.*$/, ""),
          body: p.body,
          key: i === 0,
          source: { label: "Claw AI 5.0", href: "/claw-v5" },
        }),
      );
      (result.tweets ?? []).forEach((t, i) =>
        out.push({
          id: `post-${t.id || i}`,
          kind: "post",
          at: timeOf(t.createdAt),
          tag: "Post on X",
          title: t.tweeter.name || `@${t.tweeter.username}`,
          body: t.text,
          source: t.url ? { label: "View on X", href: t.url, external: true } : { label: "X" },
          tweet: t,
        }),
      );
      (result.news ?? []).forEach((n, i) =>
        out.push({
          id: `news-${i}`,
          kind: "news",
          at: timeOf(n.publishedAt),
          tag: "News",
          title: n.title,
          body: n.summary ?? "",
          source: { label: `Read on ${n.source}`, href: n.url, external: true },
        }),
      );
    }
    if (golden?.eligible && golden.content.trim()) {
      const text = stripReportMarkdown(cleanReportMarkdown(golden.content));
      out.push({
        id: "team",
        kind: "team",
        at: timeOf(golden.publishedAt),
        tag: "Team update",
        title: "Update from the team",
        body: text,
        key: true,
        source: { label: "Golden Report", href: reportHref },
      });
    }
    return out.sort(
      (a, b) => (b.at ?? 0) - (a.at ?? 0) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
    );
  }, [sym, token.facts, tokenHref, result, golden, reportHref]);

  const [filter, setFilter] = useState<"all" | Kind>("all");
  const shown = filter === "all" ? items : items.filter((i) => i.kind === filter);
  const filters = FILTERS.filter((f) => f.key === "all" || items.some((i) => i.kind === f.key));

  /* rail: Recently generated (the viewer's other reports) */
  const { data: reports = [] } = useReports(userId ?? undefined, "crypto");
  const recent = useMemo<RecentReports | null>(() => {
    if (!userId) return null;
    const rows = (reports as Record<string, unknown>[]).filter(
      (r) => String(r.contractAddress ?? "").toLowerCase() !== address.toLowerCase(),
    );
    const list = recentReportItems(rows, "");
    if (!list.length) return null;
    return {
      items: list,
      onOpen: (id) => {
        const r = rows.find((x) => String(x.id) === id);
        if (r?.contractAddress) router.push(hrefForTokenReport(String(r.chain ?? "base"), String(r.contractAddress)));
      },
      onViewHistory: () => router.push(ACCOUNT_HUB.history),
    };
  }, [userId, reports, address, router]);

  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);

  const signIn = () => {
    if (phantomAuth || !requestShellAction("account")) login();
  };

  let state: ReactNode = null;
  if (signedOut) {
    state = (
      <div className="rx-raised wnp-empty">
        <img src="/images/claw-logo-96.webp" alt="" width={28} height={28} />
        <b>Log in to see what Claw AI and X say about {sym ?? "this token"}</b>
        <p>Claw reads the top posts on X and sums up what is moving the token.</p>
        <button type="button" className="rx-btn rx-btn--primary rx-btn--s" onClick={signIn}>
          Log in
        </button>
      </div>
    );
  } else if ((wn.loading && !result) || (!result && !wn.error && (userLoading || !authReady || !sym))) {
    state = (
      <div className="rx-raised wnp-loading">
        <WhatsNewLoading />
      </div>
    );
  } else if (wn.error) {
    state = (
      <div className="rx-raised wnp-empty" role="alert">
        <b>{wn.error}</b>
        <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={ask}>
          Try again
        </button>
      </div>
    );
  }

  const facts = token.facts;
  /** Below 1024px the rail drops under the feed: the trade card moves up, under the head. */
  const narrow = useNarrowReader();
  const quote = token.pair?.quoteToken?.symbol || token.row?.quoteSymbol || null;
  const trade = (inline: boolean) => (
    <div className={`wnp-trade${inline ? " wnp-trade--inline" : ""}`}>
      <ReportTradeCard symbol={sym} name={token.name} logo={token.logo} address={address} quickBuy />
    </div>
  );

  return (
    <div className="rx-rp-shell relative flex h-dvh w-full flex-col overflow-hidden">
      <div className="shrink-0">
        <RexHeader />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="rx-rp rp-page rx-wnp" id="main">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/base">RexScreener</Link>
            <IcoChevR />
            <Link href={REX_SCREENER_ALL_HREF}>{chainBadgeFor(chain).label}</Link>
            <IcoChevR />
            <Link href={tokenHref}>{sym ?? "Token"}</Link>
            <IcoChevR />
            <span aria-current="page">What&apos;s New</span>
          </nav>

          <div className="wnp-bar">
            <div className="wnp-bar__id">
              <ReportTokenAvatar src={token.logo} symbol={sym ?? ""} chain={chain} size={44} />
              <div className="min-w-0">
                <h1>
                  {token.name ?? sym ?? <span className="rx-skel wnp-skel" aria-label="Loading token" />}
                  {quote ? <span> / {quote}</span> : null}
                </h1>
                <span className="rx-num wnp-bar__addr">
                  {address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address}
                  <button
                    type="button"
                    onClick={() => {
                      if (copy(address)) setCopied(true);
                    }}
                    aria-label={copied ? "Contract address copied" : "Copy contract address"}
                    title="Copy contract address"
                  >
                    {copied ? <IcoCheck size={13} /> : (
                      <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M9 9h11v11H9zM5 15H4V4h11v1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                </span>
              </div>
            </div>
            <ReportHeadLinks links={token.links} explorer={explorerFor(chain, address)} />
            <div className="wnp-bar__tools">
              <Link className="rx-btn rx-btn--report rx-btn--s" href={reportGenHref}>
                <img className="rx-emo" src="/images/emoji/report.webp" alt="" width={16} height={16} />
                Full Report
              </Link>
              <button
                type="button"
                className="rx-btn rx-btn--secondary rx-btn--s"
                onClick={ask}
                disabled={!userId || !sym || wn.loading}
                title="Ask Claw for a new read"
              >
                {wn.loading ? <span className="rx-spin" aria-hidden="true" /> : <IcoRefresh size={13} />}
                Refresh
              </button>
            </div>
          </div>

          <div className="wnp-reader">
            <section className="wnp-main" aria-labelledby="wnpH">
              <div className="wnp-tools">
                <h2 id="wnpH">
                  <img className="rx-emo rx-emo--hand" src="/images/whats-new/hand.webp" alt="" width={20} height={16} />
                  What&apos;s New
                </h2>
                <div className="wnp-chips" role="group" aria-label="Filter updates">
                  {filters.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className={`rx-chip${filter === f.key ? " is-active" : ""}`}
                      aria-pressed={filter === f.key}
                      onClick={() => setFilter(f.key)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* phones and tablets: the 1-click buy right under the head (design: the rail's trade card lifted up) */}
              {narrow ? trade(true) : null}

              {state}

              {shown.length ? (
                <ul className="wnp-feed">
                  {shown.map((it) => (
                    <FeedCard key={it.id} item={it} />
                  ))}
                </ul>
              ) : !state ? (
                <div className="rx-raised wnp-empty">
                  <b>No updates of this kind yet</b>
                  <p>Pick another filter to see the rest of {sym ?? "this token"}&apos;s updates.</p>
                </div>
              ) : null}
            </section>

            <aside className="rp-rail wnp-rail" aria-label="Token details">
              {!narrow ? trade(false) : null}
              {hasFacts(facts) ? <WhatsNewFactsCard facts={facts} className="rp-card" /> : null}
              <TokenActionsCard
                symbol={sym}
                chart={{ href: tokenHref }}
                onFullReport={() => router.push(reportGenHref)}
                className="rp-card"
              />
              {recent ? <RecentReportsCard recent={recent} className="rp-card" /> : null}
            </aside>
          </div>
        </main>
      </div>

      {/* design: the footer bar (desktop) and the tab bar (phones) stay at the bottom of the screen */}
      <div className="shrink-0">
        <Footer />
      </div>
      <AskClawFab />
    </div>
  );
}
