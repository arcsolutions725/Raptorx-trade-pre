"use client";

/**
 * The Full Report page's layout (design/report.html), given everything it shows: page shell
 * (Header · page · Footer · Ask Claw), breadcrumbs, "On this page", the article (report head +
 * `body`) and the rail (Trade card, Key facts, Actions, Recently generated). ReportPageView
 * works out what goes in it. Styles: styles/pages/report-page.css.
 */

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import copy from "copy-to-clipboard";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { AskClawFab } from "@/components/ui/AskClawFab";
import {
  RecentReportsCard,
  TokenActionsCard,
  WhatsNewFactsCard,
  hasFacts,
  type RecentReports,
  type WhatsNewFacts,
} from "@/components/ui/modal/WhatsNewModal";
import type { TokenChain } from "@/lib/tokenChain";
import type { ProjectSocialLinks } from "@/lib/api/projectSocials";
import { REX_SCREENER_ALL_HREF, hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import { hrefForTokenReport } from "@/lib/appRoutes";
import { CopyReportButton } from "@/app/(rexscreener)/_components/rexchat/fullReportUi";
import { IconNews } from "@/app/(rexscreener)/_components/rexchat/screenerSideUi";
import { chainBadgeFor } from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";
import { ReportToc, type TocItem } from "./ReportToc";
import {
  IcoCheck,
  IcoChevR,
  IcoRefresh,
  IcoShare,
  ReportHeadLinks,
  ReportTokenAvatar,
  explorerFor,
} from "./reportPageUi";
import "@/styles/pages/screener-side.css";
import "@/styles/pages/report-page.css";

export type ReportFrameProps = {
  chain: TokenChain;
  address: string;
  /** The page scrolls inside this element (sections spy, jumps). */
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Below 1024px: the trade card sits in the report (in `body`), not in the rail. */
  narrow: boolean;
  sym: string | null;
  title: string | null;
  logo: string | null;
  links: ProjectSocialLinks;
  /** "Updated 9/7/2026 at 04:17 PM" for a saved report. */
  updated: string | null;
  readMin: number | null;
  busy: boolean;
  regenerate: { busy: boolean; countdown: number | null; onClick: () => void } | null;
  whatsNew: { onClick: () => void; busy: boolean; disabled: boolean };
  copyText: (() => string) | null;
  tocItems: TocItem[];
  body: ReactNode;
  tradeCard: (inline: boolean) => ReactNode;
  facts: WhatsNewFacts;
  recent: RecentReports | null;
  /** Popups (What's New, paywall). */
  children?: ReactNode;
};

export function ReportPageFrame({
  chain,
  address,
  scrollRef,
  narrow,
  sym,
  title,
  logo,
  links,
  updated,
  readMin,
  busy,
  regenerate,
  whatsNew,
  copyText,
  tocItems,
  body,
  tradeCard,
  facts,
  recent,
  children,
}: ReportFrameProps) {
  const tokenHref = hrefForScreenerToken(chain, address);
  const [shared, setShared] = useState(false);
  useEffect(() => {
    if (!shared) return;
    const t = window.setTimeout(() => setShared(false), 2000);
    return () => window.clearTimeout(t);
  }, [shared]);
  const share = () => {
    if (copy(`${window.location.origin}${hrefForTokenReport(chain, address)}`)) setShared(true);
  };

  return (
    <div className="rx-rp-shell relative flex h-screen w-full flex-col overflow-hidden">
      <div className="shrink-0">
        <RexHeader />
      </div>

      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="rx-rp rp-page" id="main">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/base">RexScreener</Link>
            <IcoChevR />
            <Link href={REX_SCREENER_ALL_HREF}>{chainBadgeFor(chain).label}</Link>
            <IcoChevR />
            <Link href={tokenHref}>{sym ?? "Token"}</Link>
            <IcoChevR />
            <span aria-current="page">Full Report</span>
          </nav>

          <div className="rp-reader">
            <ReportToc items={tocItems} scrollRoot={scrollRef} />

            <article className="rx-raised rp-article rx-ss" aria-labelledby="rpTitle" aria-busy={busy || undefined}>
              <header className="rep-head">
                <ReportTokenAvatar src={logo} symbol={sym ?? ""} chain={chain} />
                <span className="rx-eyebrow rep-head__eyebrow">Full Report · Rex Pilot</span>
                <h1 id="rpTitle" className="rep-head__title">
                  {title ?? <span className="rx-skel rep-head__skel" aria-label="Loading token" />}
                </h1>
                <ReportHeadLinks links={links} explorer={explorerFor(chain, address)} />
                {updated ? (
                  <span className="rx-num rep-head__upd">
                    {updated}
                    {readMin ? ` · ${readMin} min read` : ""}
                  </span>
                ) : null}
                <div className="rep-head__tools">
                  {regenerate ? (
                    <button
                      type="button"
                      className={`rx-icon-btn panel-ctl${regenerate.busy ? " ss-rh__count" : ""}`}
                      onClick={regenerate.onClick}
                      disabled={regenerate.busy}
                      aria-label={
                        regenerate.busy
                          ? `Regenerating, ${regenerate.countdown ?? ""} seconds left`
                          : "Regenerate report"
                      }
                      title={regenerate.busy ? "Regenerating…" : "Regenerate"}
                    >
                      {regenerate.busy ? <span>{regenerate.countdown}s</span> : <IcoRefresh />}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="rx-btn rx-btn--news rx-btn--s"
                    onClick={whatsNew.onClick}
                    disabled={whatsNew.disabled}
                    aria-label={`What's New${sym ? ` for ${sym}` : ""}`}
                  >
                    {whatsNew.busy ? <span className="rx-spin" aria-hidden="true" /> : <IconNews />}
                    What&apos;s New
                  </button>
                  <span className="ss-tipwrap">
                    <button
                      type="button"
                      className={`rx-icon-btn panel-ctl${shared ? " ss-rh__ok" : ""}`}
                      onClick={share}
                      aria-label={shared ? "Link copied" : "Share report"}
                      title={shared ? "Link copied" : "Share"}
                    >
                      {shared ? <IcoCheck /> : <IcoShare />}
                    </button>
                    {shared ? (
                      <span className="ss-tip" role="status">
                        Link copied
                      </span>
                    ) : null}
                  </span>
                  {copyText ? <CopyReportButton getText={copyText} /> : null}
                </div>
              </header>

              <div className="rp-body">{body}</div>
            </article>

            <aside className="rp-rail" aria-label="Token details">
              {!narrow ? tradeCard(false) : null}
              {hasFacts(facts) ? <WhatsNewFactsCard facts={facts} className="rp-card" /> : null}
              <TokenActionsCard
                symbol={sym}
                chart={{ href: tokenHref }}
                onWhatsNew={sym ? whatsNew.onClick : null}
                whatsNewBusy={whatsNew.busy}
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
      {children}
    </div>
  );
}
