/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

/**
 * Full Report page (design/report.html): breadcrumbs; "On this page" left; the Rex Pilot report in
 * the middle; Trade <SYM> (swap), Key facts, Actions and Recently generated on the right. Below
 * 1024px it is one column: section pills on top, the trade card under "In short", the rail last.
 *
 * The report is the viewer's own Rex Pilot report, found and made the way the screener sidebar does
 * it (useTokenReport): newest saved report for this contract, else Generate (useGenerateRexReport,
 * streamed). Signed out, the report area asks to log in. Token head and Key facts come from the token
 * page's sources (screener token row + DexScreener pair). Styles: styles/pages/report-page.css.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { PaywallModal } from "@/components/ui/modal/PaywallModal";
import { WhatsNewModal, type RecentReports } from "@/components/ui/modal/WhatsNewModal";
import type { Chain } from "@/hooks/useTrendingTokens";
import { useReportWithConversation } from "@/hooks/useReports";
import { useRegenerateReport } from "@/hooks/useRegenerateReport";
import { useWhatsNew } from "@/hooks/useWhatsNew";
import { useMarketReportStream } from "@/lib/storage/marketReportStreamStore";
import { toDexChainSlug } from "@/lib/api/dexscreener";
import { displayReportSectionTitle } from "@/lib/reportToc";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import { ACCOUNT_HUB, hrefForTokenReport } from "@/lib/appRoutes";
import { reportTokenChain, type TokenChain } from "@/lib/tokenChain";
import {
  IN_SHORT_ID,
  ReportInShort,
  recentReportItems,
  reportCopyText,
  reportReadMinutes,
  useReportInShort,
} from "@/app/(rexscreener)/_components/rexchat/fullReportUi";
import {
  useNarrowReader,
  useReportPageToken,
  useReportPageUser,
  useTokenReport,
} from "./useReportPageData";
import {
  ReportSkeleton,
  SavedReportSections,
  StreamingReport,
  reportIsBnb,
  useGoldenTeamUpdate,
  useReportSections,
} from "./ReportBody";
import type { TocItem } from "./ReportToc";
import { ReportPageFrame } from "./ReportPageFrame";
import { ReportTradeCard } from "./ReportTradeCard";
import {
  IcoLock,
  prefersReducedMotion,
  updatedLine,
  useGenCountdown,
} from "./reportPageUi";

type Mode = "loading" | "signedOut" | "account" | "empty" | "generating" | "report" | "reportError";

export default function ReportPageView({
  chain,
  address,
}: {
  chain: TokenChain;
  address: string;
}) {
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowReader();
  const addrN = address.trim().toLowerCase();

  const { authReady, authenticated, userId, userLoading } = useReportPageUser();
  const token = useReportPageToken(chain, address);
  const rep = useTokenReport({
    userId,
    address,
    chain,
    ticker: token.symbol,
    projectName: token.name,
  });

  /* ---------- the saved report ---------- */
  const {
    data: report,
    isError: reportError,
    refetch: refetchReport,
  } = useReportWithConversation(userId ?? undefined, rep.savedId);
  const shown: any = report ?? rep.generatedHere ?? null;

  const { isRegenerating, regenerateReport } = useRegenerateReport({
    userId,
    onReportRegenerated: () => {
      void refetchReport();
    },
  });
  const regenStream = useMarketReportStream(report?.contractAddress ?? null);
  const [regenAt, setRegenAt] = useState<number | null>(null);
  const [regenError, setRegenError] = useState<string | null>(null);
  useEffect(() => {
    setRegenAt(isRegenerating ? Date.now() : null);
  }, [isRegenerating]);
  const regenCountdown = useGenCountdown(regenAt);
  const genCountdown = useGenCountdown(rep.startedAt);

  /* ---------- which report text is on screen ---------- */
  const generating = rep.isGenerating;
  const regenText = isRegenerating && regenStream.isStreamForKey ? regenStream.partialText : "";
  const savedMd = String(shown?.content ?? "");
  const md = generating ? rep.partialText : regenText || savedMd;
  const streaming = generating || regenText.length > 0;
  const isBnb = reportIsBnb({
    chain: report?.chain ?? chain,
    dexData: report?.dexData ?? token.pair,
    contractAddress: address,
  });
  // Golden Report team update (merged into the report like the sidebar does): only when there is a report to show
  const golden = useGoldenTeamUpdate(userId ? address : null, toDexChainSlug(chain) ?? chain);
  const { sections, preamble } = useReportSections(md, isBnb, golden);
  const inShort = useReportInShort(sections, {
    reportId: shown?.id ? String(shown.id) : null,
    userId,
    enabled: !streaming,
  });
  const readMin = useMemo(() => (streaming ? null : reportReadMinutes(md)), [streaming, md]);

  let mode: Mode = "loading";
  if (!authReady) mode = "loading";
  else if (!authenticated) mode = "signedOut";
  else if (!userId) mode = userLoading ? "loading" : "account";
  else if (generating) mode = "generating";
  else if (rep.savedId || rep.generatedHere) {
    if (shown) mode = "report";
    else mode = reportError ? "reportError" : "loading";
  } else if (rep.noReport) mode = "empty";

  /* ---------- Full Report button on the token page: ?generate=1 makes the report if there is none ---------- */
  const [autoGen, setAutoGen] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("generate") !== "1") return;
    setAutoGen(true);
    url.searchParams.delete("generate");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  const { savedId, generatedHere, noReport, canGenerate, generate } = rep;
  useEffect(() => {
    if (!autoGen) return;
    if (authReady && !authenticated) return; // waits on the log-in prompt
    if (savedId || generatedHere || generating) {
      setAutoGen(false);
      return;
    }
    if (noReport && canGenerate) {
      setAutoGen(false);
      void generate();
    }
  }, [autoGen, authReady, authenticated, savedId, generatedHere, generating, noReport, canGenerate, generate]);

  /* ---------- token naming ---------- */
  const sym =
    String(report?.ticker || token.symbol || "")
      .replace(/^\$/, "")
      .trim() || null;
  const fullName = String(report?.projectName || token.name || "").trim() || null;
  const title = sym
    ? fullName && fullName.toLowerCase() !== sym.toLowerCase()
      ? `${sym} · ${fullName}`
      : sym
    : fullName;
  const tokenHref = hrefForScreenerToken(chain, address);
  const updated = mode === "report" && !streaming ? updatedLine(shown?.updatedAt ?? shown?.createdAt) : null;

  /* ---------- "On this page" ---------- */
  const tocItems = useMemo<TocItem[]>(() => {
    if (mode !== "report" && mode !== "generating") return [];
    return [
      ...(inShort ? [{ id: IN_SHORT_ID, title: "In short" }] : []),
      ...sections.filter((s) => !s.isReportTitle).map((s) => ({ id: s.id, title: displayReportSectionTitle(s.title) })),
    ];
  }, [mode, inShort, sections]);

  /* ---------- head tools ---------- */
  const regenerate = async () => {
    if (!report?.id) return;
    setRegenError(null);
    try {
      await regenerateReport({
        reportId: String(report.id),
        streamContractAddress: report.contractAddress,
      });
      await refetchReport();
    } catch {
      setRegenError("The report could not be regenerated. Please try again.");
    }
  };
  const getCopyText = useCallback(
    () =>
      reportCopyText({
        ticker: shown?.ticker ?? sym,
        projectName: shown?.projectName ?? fullName,
        updatedAt: shown?.updatedAt,
        sections,
      }),
    [shown?.ticker, shown?.projectName, shown?.updatedAt, sym, fullName, sections],
  );

  /* ---------- What's New (the popup the sidebar report opens) ---------- */
  const whatsNew = useWhatsNew(userId);
  const [wnOpen, setWnOpen] = useState(false);
  const openWhatsNew = () => {
    if (!userId) {
      requestShellAction("account");
      return;
    }
    if (!sym) return;
    setWnOpen(true);
    whatsNew
      .fetchWhatsNew({
        contractAddress: address,
        ticker: sym,
        projectName: fullName ?? undefined,
        chain: report?.chain || chain,
        imageUrl: token.logo ?? undefined,
      })
      .catch(() => {
        /* the error is on the hook */
      });
  };

  /* ---------- Recently generated: the viewer's other token reports, each on its own report page ---------- */
  const openOtherReport = useCallback(
    async (id: string) => {
      const row = rep.rows.find((r) => String(r.id) === id);
      const ca = row?.contractAddress?.trim();
      if (!ca || !userId) return;
      let c: string | undefined;
      try {
        const res = await fetch(`/api/reports/${encodeURIComponent(id)}`, {
          headers: { "x-user-id": userId },
        });
        const j = await res.json().catch(() => ({}));
        const r = j?.report;
        c = reportTokenChain({ contractAddress: ca, chain: r?.chain, dexChainId: r?.dexData?.chainId });
      } catch {
        /* fall through */
      }
      if (!c && !/^0x/i.test(ca)) c = "solana";
      router.push(c ? hrefForTokenReport(c, ca) : ACCOUNT_HUB.history);
    },
    [rep.rows, userId, router],
  );
  const recent = useMemo<RecentReports | null>(() => {
    if (!userId) return null;
    const time = (r: { updatedAt?: string; createdAt?: string }) => {
      const t = new Date(String(r.updatedAt ?? r.createdAt ?? "")).getTime();
      return Number.isNaN(t) ? 0 : t;
    };
    const seen = new Set<string>([addrN]);
    const others = rep.rows
      .filter((r) => r?.id && r.contractAddress)
      .slice()
      .sort((a, b) => time(b) - time(a))
      .filter((r) => {
        const k = r.contractAddress!.trim().toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const items = recentReportItems(others as unknown as Record<string, unknown>[], "");
    return items.length
      ? { items, onOpen: (id) => void openOtherReport(id), onViewHistory: () => router.push(ACCOUNT_HUB.history) }
      : null;
  }, [userId, rep.rows, addrN, openOtherReport, router]);

  /* ---------- Trade card: rail on desktop, under "In short" below 1024px ---------- */
  // (Base only: an old report on another chain has nothing to trade here)
  const tradeCard = (inline: boolean) =>
    chain === "base" ? (
      <ReportTradeCard symbol={sym} name={token.name} logo={token.logo} address={address} inline={inline} />
    ) : null;
  const tradeInline = narrow ? tradeCard(true) : null;

  /* ---------- report area ---------- */
  const gate = (
    <div className="rp-gate">
      <span className="rp-gate__mark" aria-hidden="true">
        <IcoLock />
      </span>
      <h2>Log in to read the full report</h2>
      <p>
        Rex Pilot&apos;s full report{sym ? ` on ${sym}` : ""}: what it is, what the community on X is
        saying, the market numbers and a technical read. Log in to open it or generate a new one.
      </p>
      <button type="button" className="rx-btn rx-btn--primary rx-btn--l" onClick={() => requestShellAction("account")}>
        Log in
      </button>
    </div>
  );

  const empty = (
    <div className="rp-gate">
      <span className="rp-gate__mark rp-gate__mark--report" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/emoji/report.webp" alt="" width={26} height={26} />
      </span>
      <h2>No full report{sym ? ` on ${sym}` : ""} yet</h2>
      <p>
        Rex Pilot reads the token&apos;s market data and the latest posts on X, then writes the full
        report: what it is, community chatter, top posts, the numbers and a technical read.
      </p>
      <button
        type="button"
        className="rx-btn rx-btn--report rx-btn--l"
        onClick={() => void rep.generate()}
        disabled={!rep.canGenerate}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rx-emo" src="/images/emoji/report.webp" alt="" width={16} height={16} />
        Generate Full Report
      </button>
      {!rep.canGenerate && !token.loading ? (
        <p className="rx-help">This token&apos;s details didn&apos;t load, so the report can&apos;t be generated right now.</p>
      ) : null}
      {rep.error ? (
        <p className="rx-help rx-help--error" role="alert">
          {rep.error}
        </p>
      ) : null}
    </div>
  );

  let body: ReactNode;
  if (mode === "signedOut") {
    body = (
      <>
        {gate}
        {tradeInline}
      </>
    );
  } else if (mode === "account") {
    body = (
      <>
        <div className="rp-gate">
          <h2>Your account didn&apos;t load</h2>
          <p>Refresh the page to try again.</p>
        </div>
        {tradeInline}
      </>
    );
  } else if (mode === "reportError") {
    body = (
      <>
        <div className="rp-gate">
          <h2>The report didn&apos;t load</h2>
          <button type="button" className="rx-btn rx-btn--secondary" onClick={() => void refetchReport()}>
            Try again
          </button>
        </div>
        {tradeInline}
      </>
    );
  } else if (mode === "empty") {
    body = (
      <>
        {empty}
        {tradeInline}
      </>
    );
  } else if (mode === "generating") {
    body = (
      <>
        <div className="rp-genbar" role="status">
          <span className="rx-spin" aria-hidden="true" />
          <span>
            Rex Pilot is writing the full report
            {genCountdown != null ? <b className="rx-num"> · {genCountdown}s</b> : null}
          </span>
        </div>
        {tradeInline}
        <StreamingReport
          preamble={preamble}
          sections={sections}
          dexData={token.pair}
          isBnb={isBnb}
          hasText={md.trim().length > 0}
        />
      </>
    );
  } else if (mode === "report") {
    body = (
      <>
        {inShort ? <ReportInShort text={inShort} /> : null}
        {tradeInline}
        {regenError ? (
          <p className="rx-help rx-help--error" role="alert">
            {regenError}
          </p>
        ) : null}
        {streaming ? (
          <StreamingReport preamble={preamble} sections={sections} dexData={token.pair} isBnb={isBnb} hasText />
        ) : (
          <SavedReportSections
              report={shown}
              sections={sections}
              userId={userId!}
              isBnb={isBnb}
              busy={isRegenerating}
              onRefetch={() => void refetchReport()}
            />
        )}
      </>
    );
  } else {
    body = (
      <>
        <ReportSkeleton />
        {tradeInline}
      </>
    );
  }

  return (
    <ReportPageFrame
      chain={chain}
      address={address}
      scrollRef={scrollRef}
      narrow={narrow}
      sym={sym}
      title={title}
      logo={token.logo}
      links={token.links}
      updated={updated}
      readMin={readMin}
      busy={mode === "loading" || mode === "generating"}
      regenerate={
        mode === "report" && report?.id
          ? { busy: isRegenerating, countdown: regenCountdown, onClick: () => void regenerate() }
          : null
      }
      whatsNew={{ onClick: openWhatsNew, busy: whatsNew.loading, disabled: whatsNew.loading || (!!userId && !sym) }}
      copyText={mode === "report" && !streaming ? getCopyText : null}
      tocItems={tocItems}
      body={body}
      tradeCard={tradeCard}
      facts={token.facts}
      recent={recent}
    >
      <PaywallModal
        open={rep.paywall}
        onClose={rep.closePaywall}
        context="rexscreener"
        paymentMetadata={userId ? { userId } : undefined}
      />
      <WhatsNewModal
        open={wnOpen}
        onClose={() => {
          setWnOpen(false);
          whatsNew.clear();
        }}
        loading={whatsNew.loading}
        error={whatsNew.error}
        result={whatsNew.result}
        fallbackLinks={token.links}
        imageUrl={token.logo}
        symbol={sym}
        facts={token.facts}
        actions={{
          chart: { href: tokenHref },
          // the report is right behind the popup: close it and start the report from the top
          onFullReport: () =>
            scrollRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" }),
        }}
        recent={recent}
      />
    </ReportPageFrame>
  );
}
