/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useState, type ReactNode } from "react";
import copy from "copy-to-clipboard";
import type { WhatsNewTweet } from "@/lib/api/tweetQuality";
import type { NewsItem } from "@/lib/api/news";
import type { ProjectSocialLinks } from "@/lib/api/projectSocials";
import "@/styles/pages/reports.css";

/**
 * The What's New mini-report itself (design shell.js RX.whatsNew): lead, kind filter, summary
 * points, top posts on X and the project links. Shared by the What's New popup (WhatsNewModal)
 * and the Exchange page's What's New column, so both read the same /api/whats-new answer the
 * same way. Renders the inside of `.rx-wn__main`; the caller owns the frame and the head.
 */

export type WhatsNewParagraph = { title: string; body: string };

export type WhatsNewResult = {
  summary: string;
  paragraphs?: WhatsNewParagraph[];
  tweets: WhatsNewTweet[];
  /** Recent web articles about the token (lib/api/news). */
  news?: NewsItem[];
  metadata?: {
    contractAddress: string;
    ticker: string;
    projectName?: string | null;
    generatedAt?: string;
    links?: ProjectSocialLinks;
    imageUrl?: string | null;
  };
};

/** Source icons (design/assets/whats-new). */
const WN = (k: string) => `/images/whats-new/${k}.webp`;
/** The bouncing Rex shown while the mini-report loads. */
export const WHATS_NEW_MASCOT = encodeURI("/images/what'snew/Orange Rex Logo.png");

const SOCIALS: { key: keyof ProjectSocialLinks; label: string }[] = [
  { key: "website", label: "Website" },
  { key: "telegram", label: "Telegram" },
  { key: "twitter", label: "X" },
  { key: "reddit", label: "Reddit" },
];

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function parseDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    const d = new Date(numeric > 1e12 ? numeric : numeric * 1000);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Compact age, as in the prototype list: "now", "22m", "1h", "3d", "2w", "4mo", "1y". */
function compactAge(raw: string): string {
  const d = parseDate(raw);
  if (!d) return "";
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d`;
  if (days < 35) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

/** "updated just now" / "updated 5 min ago" / "updated 2 h ago" from the API's generatedAt. */
export function whatsNewUpdatedLabel(raw?: string): string | null {
  const d = parseDate(raw);
  if (!d) return null;
  const m = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  if (m < 1) return "updated just now";
  if (m < 60) return `updated ${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `updated ${h} h ago`;
  return `updated ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/** The line under the What's New title (popup head). */
export function whatsNewSubtitle(loading: boolean, result: WhatsNewResult | null): string {
  if (loading && result?.tweets?.length) return "Posts are in. Writing the readout…";
  if (loading) return "Reading the latest posts on X…";
  if (!result) return "Mini-report from top posts on X";
  return ["Mini-report from top posts on X", whatsNewUpdatedLabel(result.metadata?.generatedAt)]
    .filter(Boolean)
    .join(" · ");
}

function paragraphsFromResult(result: WhatsNewResult): WhatsNewParagraph[] {
  if (result.paragraphs?.length) return result.paragraphs;
  const text = (result.summary || "").trim();
  if (!text) return [];
  return [{ title: "What's happening", body: text }];
}

export const IconExt = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
export const IconCopy = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 9h11v11H9zM5 15H4V4h11v1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
  </svg>
);
export const IconCheck = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const IconHeart = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z" fill="currentColor" />
  </svg>
);
const IconRepost = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 7h11v5M17 17H6v-5M15 4l3 3-3 3M9 20l-3-3 3-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const IconEye = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" strokeWidth="2" />
    <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
  </svg>
);
const IconVerified = () => (
  <svg className="rx-wn__verified" viewBox="0 0 24 24" aria-label="Verified account" role="img">
    <path d="M12 2l2.4 1.8 3-.2.9 2.9 2.5 1.7-.9 2.9.9 2.9-2.5 1.7-.9 2.9-3-.2L12 22l-2.4-1.8-3 .2-.9-2.9-2.5-1.7.9-2.9-.9-2.9 2.5-1.7.9-2.9 3 .2z" fill="currentColor" />
    <path d="M8 12.2l2.6 2.6L16.2 9" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Per-update "Copy" (design whats-new.html .feed__foot): copies that update, says "Copied" for a moment. */
function CopyUpdateButton({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <>
      <button
        type="button"
        className={`rx-btn rx-btn--ghost rx-btn--s rx-wn__copy${copied ? " is-done" : ""}`}
        onClick={() => {
          if (copy(text)) setCopied(true);
        }}
        aria-label={copied ? `${what} copied` : `Copy ${what}`}
      >
        {copied ? <IconCheck /> : <IconCopy />}
        <span aria-hidden="true">{copied ? "Copied" : "Copy"}</span>
      </button>
      <span className="sr-only" role="status">
        {copied ? `${what} copied` : ""}
      </span>
    </>
  );
}

type UpdateKind = "all" | "summary" | "posts" | "news" | "market";
const UPDATE_KINDS: { key: UpdateKind; label: string }[] = [
  { key: "all", label: "All updates" },
  { key: "summary", label: "Summary" },
  { key: "posts", label: "Posts on X" },
  { key: "news", label: "News" },
  { key: "market", label: "Market" },
];

/** The same 24h market line the full What's New page shows under its Market filter. */
export type WhatsNewMarketFacts = {
  change24h?: number | null;
  volume24h?: number | null;
  liquidityUsd?: number | null;
  marketCap?: number | null;
};

function marketUsd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function marketUpdate(ticker: string, facts?: WhatsNewMarketFacts | null): { title: string; body: string } | null {
  if (!facts) return null;
  const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const { change24h: chg, volume24h: vol } = facts;
  if (!isNum(chg) && !isNum(vol)) return null;
  const sym = ticker || "This token";
  const title = isNum(chg)
    ? Math.abs(chg) < 0.01
      ? `${sym} held its price over 24 hours`
      : `${sym} ${chg > 0 ? "rose" : "fell"} ${Math.abs(chg).toFixed(2)}% in 24 hours`
    : `${sym} traded ${marketUsd(vol as number)} in 24 hours`;
  const bits: string[] = [];
  if (isNum(vol)) bits.push(`Trading volume reached ${marketUsd(vol)} in 24 hours`);
  if (isNum(facts.liquidityUsd)) bits.push(`with ${marketUsd(facts.liquidityUsd)} of liquidity behind the price`);
  let body = bits.join(", ");
  if (isNum(facts.marketCap)) body += `${body ? ". " : ""}Market cap stands at ${marketUsd(facts.marketCap)}`;
  return { title, body: body ? `${body}.` : "" };
}

/** "We're digging into what the market is saying…" (loading). */
export function WhatsNewLoading() {
  return (
    <div className="rx-wn__state" role="status">
      <img src={WHATS_NEW_MASCOT} alt="" width={72} height={77} className="whats-new-mascot-bounce" />
      <p>
        We&apos;re digging into what the market is saying
        <span className="whats-new-ellipsis" aria-hidden />
      </p>
    </div>
  );
}

export function WhatsNewContent({
  loading = false,
  error = null,
  result,
  ticker,
  projectName,
  links,
  marketFacts = null,
  afterLead = null,
  footer = null,
}: {
  loading?: boolean;
  error?: string | null;
  result: WhatsNewResult | null;
  /** Ticker without "$". */
  ticker: string;
  projectName: string;
  links?: ProjectSocialLinks;
  /** 24h figures for the Market section, the same read as the full What's New page. */
  marketFacts?: WhatsNewMarketFacts | null;
  /** Right after the lead (or the loading / error state), e.g. the popup's Trade card on phones. */
  afterLead?: ReactNode;
  /** After everything else, e.g. the popup's side cards on phones. */
  footer?: ReactNode;
}) {
  const [kind, setKind] = useState<UpdateKind>("all");

  // every new read starts on "All updates"
  useEffect(() => {
    setKind("all");
  }, [result]);

  if (loading && !result) {
    return (
      <>
        <WhatsNewLoading />
        {afterLead}
        {footer}
      </>
    );
  }
  if (error) {
    return (
      <>
        <div className="rx-wn__error" role="alert">
          {error}
        </div>
        {afterLead}
        {footer}
      </>
    );
  }
  if (!result) return null;

  const paragraphs = paragraphsFromResult(result);
  const tweets = result.tweets ?? [];
  const news = result.news ?? [];
  const market = marketUpdate(ticker, marketFacts);
  const kinds = UPDATE_KINDS.filter((k) => (k.key !== "market" || market) && (k.key !== "news" || news.length));
  const showSummary = kind === "all" || kind === "summary";
  const showPosts = kind === "all" || kind === "posts";
  const showNews = news.length > 0 && (kind === "all" || kind === "news");
  const showMarket = !!market && (kind === "all" || kind === "market");

  return (
    <>
      <p className="rx-wn__lead">
        Here&apos;s the latest on{" "}
        {projectName ? (
          <>
            <b>{projectName}</b>
            {ticker && ticker.toLowerCase() !== projectName.toLowerCase() ? ` (${ticker})` : ""}
          </>
        ) : (
          <b>{ticker || "this token"}</b>
        )}
        , from the top posts on X{news.length ? " and the news" : ""}.
      </p>

      {afterLead}

      {/* kind filter (design whats-new.html #newsChips): the two kinds this read has */}
      <div className="rx-wn__chips" role="group" aria-label="Filter updates">
        {kinds.map((k) => (
          <button
            key={k.key}
            type="button"
            className={`rx-chip${kind === k.key ? " is-active" : ""}`}
            aria-pressed={kind === k.key}
            onClick={() => setKind(k.key)}
          >
            {k.label}
          </button>
        ))}
      </div>

      {showSummary && !paragraphs.length && tweets.length ? (
        <p className="rx-wn__lead" role="status">
          Writing the readout…
        </p>
      ) : null}

      {showSummary ? (
        paragraphs.length ? (
          <ol className="rx-wn__list" aria-label="Summary">
            {paragraphs.map((p, i) => {
              const head = p.title.replace(/\.*$/, ".");
              return (
                <li key={`${p.title}-${i}`} className="rx-wn__item rx-wn__item--point">
                  {/* Rex's red pointing hand, as on the live What's New (owner, 2026-12-15); 80px webp of hand.png */}
                  <img className="rx-wn__src" src={WN("hand")} alt="" width={22} height={17} />
                  <p>
                    <b>{head}</b> {p.body}
                  </p>
                  <CopyUpdateButton text={`${head} ${p.body}`} what={`update “${p.title}”`} />
                </li>
              );
            })}
          </ol>
        ) : kind === "summary" ? (
          <p className="rx-wn__empty">No summary for {ticker || "this token"} yet.</p>
        ) : null
      ) : null}

      {showMarket && market ? (
        <ol className="rx-wn__list" aria-label="Market">
          <li className="rx-wn__item rx-wn__item--point">
            <img className="rx-wn__src" src={WN("hand")} alt="" width={22} height={17} />
            <p>
              <b>{market.title}</b> {market.body}
            </p>
            <CopyUpdateButton text={`${market.title} ${market.body}`} what="the market update" />
          </li>
        </ol>
      ) : kind === "market" ? (
        <p className="rx-wn__empty">No market update for {ticker || "this token"} yet.</p>
      ) : null}

      {showPosts ? <h3 className="rx-wn__sub">Top posts on X</h3> : null}
      {!showPosts ? null : tweets.length === 0 ? (
        <p className="rx-wn__empty">No recent posts found for this ticker right now.</p>
      ) : (
        <ol className="rx-wn__list" aria-label="Top posts on X">
          {tweets.map((t) => {
            const age = compactAge(t.createdAt);
            const pfp = t.tweeter.publicImageUrl;
            const who = [t.tweeter.name, t.tweeter.username ? `@${t.tweeter.username}` : ""]
              .filter(Boolean)
              .join(" ");
            return (
              <li key={t.id || t.url || t.text.slice(0, 24)} className="rx-wn__item">
                <img className="rx-wn__src" src={WN("x")} alt="" width={18} height={18} />
                <div className="min-w-0">
                  <div className="rx-wn__by">
                    {pfp ? <img className="rx-wn__pfp" src={pfp} alt="" loading="lazy" /> : null}
                    <b>{t.tweeter.name || `@${t.tweeter.username}`}</b>
                    {t.tweeter.isBlueVerified ? <IconVerified /> : null}
                    {t.tweeter.username ? <span>@{t.tweeter.username}</span> : null}
                    {t.tweeter.followers > 0 ? (
                      <span className="rx-wn__fol">{formatCount(t.tweeter.followers)} followers</span>
                    ) : null}
                  </div>
                  <p className="rx-wn__text">{t.text}</p>
                  <div className="rx-wn__meta">
                    <span className="rx-wn__likes" aria-label={`${t.likeCount} likes`}>
                      <IconHeart />
                      {formatCount(t.likeCount)}
                    </span>
                    <span aria-label={`${t.retweetCount} reposts`}>
                      <IconRepost />
                      {formatCount(t.retweetCount)}
                    </span>
                    {t.viewCount > 0 ? (
                      <span aria-label={`${t.viewCount} views`}>
                        <IconEye />
                        {formatCount(t.viewCount)}
                      </span>
                    ) : null}
                    <CopyUpdateButton
                      text={[t.text, who ? `— ${who}` : "", t.url || ""].filter(Boolean).join("\n")}
                      what={t.tweeter.username ? `post by @${t.tweeter.username}` : "post"}
                    />
                  </div>
                </div>
                {t.url ? (
                  <a
                    className="rx-wn__open"
                    href={t.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open the post by @${t.tweeter.username} on X${age ? `, ${age} ago` : ""}`}
                  >
                    {age ? <time dateTime={parseDate(t.createdAt)?.toISOString()}>{age}</time> : null}
                    <IconExt />
                  </a>
                ) : age ? (
                  <span className="rx-wn__open">
                    <time dateTime={parseDate(t.createdAt)?.toISOString()}>{age}</time>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      {showNews ? (
        <>
          <h3 className="rx-wn__sub">In the news</h3>
          <ol className="rx-wn__list" aria-label="In the news">
            {news.map((n) => {
              const age = compactAge(n.publishedAt);
              return (
                <li key={n.url} className="rx-wn__item">
                  <img className="rx-wn__src" src={WN("browser")} alt="" width={18} height={18} />
                  <div className="min-w-0">
                    <div className="rx-wn__by">
                      <b>{n.source}</b>
                    </div>
                    <p className="rx-wn__text">{n.title}</p>
                  </div>
                  <a
                    className="rx-wn__open"
                    href={n.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Read “${n.title}” on ${n.source}${age ? `, ${age} ago` : ""}`}
                  >
                    {age ? <time dateTime={n.publishedAt}>{age}</time> : null}
                    <IconExt />
                  </a>
                </li>
              );
            })}
          </ol>
        </>
      ) : null}

      <ul className="rx-wn__checks" aria-label="Project links">
        {SOCIALS.map((s) => {
          const href = links?.[s.key];
          return (
            <li key={s.key}>
              {href ? (
                <a className="rx-wn__check" href={href} target="_blank" rel="noopener noreferrer">
                  <img src={WN("check")} alt="" width={14} height={14} />
                  {s.label}
                  <IconExt size={10} />
                </a>
              ) : (
                <span className="rx-wn__check">
                  <img src={WN("cross")} alt="" width={14} height={14} />
                  No {s.label} listed
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {footer}
    </>
  );
}
