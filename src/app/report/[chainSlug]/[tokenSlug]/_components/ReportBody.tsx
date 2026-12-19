/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

/**
 * The report text on the Full Report page: a saved Rex Pilot report (same section rules, widgets
 * and markdown as the screener sidebar's ChatInterface) or the report while it streams in
 * (RexPilotReportSectionsStream). Section markup and typography: styles/pages/screener-side.css
 * (.rx-ss .ss-report / .ss-sec / .ss-md / .ss-tw*), page spacing in styles/pages/report-page.css.
 */

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CoinOMetry } from "@/components/CoinOMetry";
import { HolderAnalyticsComponent } from "@/components/analytics/HolderAnalytics";
import { BirdeyeSafetyAnalyticsComponent } from "@/components/analytics/BirdeyeSafetyAnalytics";
import type { DexScreenerPair } from "@/lib/api/dexscreener";
import {
  displayReportSectionTitle,
  parseRexScreenerReportSections,
  stripBnbOnlyReportSectionsFromMarkdown,
  type RexReportSection,
} from "@/lib/reportToc";
import { mergeGoldenTeamUpdatesSections } from "@/lib/goldenReportTeamUpdate";
import { isBscForBnbAnalyticsSections } from "@/utils/detectChain";
import {
  renderScreenerReportMarkdown,
  screenerReportSectionBadge,
} from "@/app/(rexscreener)/_components/rexchat/rexPilotReportMarkdown";
import { RexPilotReportSectionsStream } from "@/app/(rexscreener)/_components/rexchat/RexPilotReportSectionsStream";
import { ReportTweetCards } from "@/app/(rexscreener)/_components/rexchat/ReportTweetCards";
import { IconRefresh } from "@/app/(rexscreener)/_components/rexchat/screenerSideUi";

type Golden = { eligible: boolean; content: string; publishedAt: string | null };

/** Published Golden Report team update for a contract (same public route the sidebar reads). */
export function useGoldenTeamUpdate(address: string | null | undefined, chain: string | null | undefined) {
  const { data } = useQuery({
    queryKey: ["golden-team-updates-public", address ?? "", chain ?? ""],
    enabled: !!address,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Golden> => {
      const u = new URL("/api/golden-reports/team-updates/public", window.location.origin);
      u.searchParams.set("contractAddress", address!);
      if (chain) u.searchParams.set("chain", chain);
      try {
        const res = await fetch(u.toString());
        const j = await res.json().catch(() => ({}));
        if (!j?.ok) return { eligible: false, content: "", publishedAt: null };
        return {
          eligible: Boolean(j.eligible),
          content: typeof j.content === "string" ? j.content : "",
          publishedAt: typeof j.publishedAt === "string" ? j.publishedAt : null,
        };
      } catch {
        return { eligible: false, content: "", publishedAt: null };
      }
    },
  });
  return data ?? null;
}

/** Report markdown → visible sections (BNB-only sections dropped off BNB, Golden team update merged in). */
export function useReportSections(
  markdown: string,
  isBnb: boolean,
  golden: Golden | null,
): { sections: RexReportSection[]; preamble: string } {
  return useMemo(() => {
    const md = stripBnbOnlyReportSectionsFromMarkdown(markdown, isBnb);
    const base = parseRexScreenerReportSections(md, isBnb);
    const sections = golden?.eligible
      ? mergeGoldenTeamUpdatesSections(base, golden.content || "", golden.publishedAt)
      : base;
    // text before the first heading (the parser skips it)
    let preamble = "";
    if (md.trim()) {
      const lines = md.split("\n");
      const first = lines.findIndex((l) => /^#+\s/.test(l.trimStart()));
      if (first > 0) preamble = lines.slice(0, first).join("\n").trim();
    }
    return { sections, preamble };
  }, [markdown, isBnb, golden]);
}

export function reportIsBnb(opts: { chain?: string | null; dexData?: unknown; contractAddress?: string | null }) {
  return isBscForBnbAnalyticsSections({
    explicitChain: opts.chain ?? undefined,
    dexData: opts.dexData as any,
    contractAddress: opts.contractAddress ?? "",
  });
}

const asPair = (d: unknown): DexScreenerPair | null => {
  const o = d as any;
  return o?.baseToken?.symbol && o?.quoteToken?.symbol ? (o as DexScreenerPair) : null;
};

/** A saved report's sections with the sidebar's widgets: Top Tweets cards, Coin-O-Metry, BNB analytics. */
export function SavedReportSections({
  report,
  sections,
  userId,
  isBnb,
  busy,
  onRefetch,
}: {
  report: any;
  sections: RexReportSection[];
  userId: string;
  isBnb: boolean;
  /** The report is being regenerated (tweets come back with it). */
  busy: boolean;
  onRefetch: () => void;
}) {
  const qc = useQueryClient();
  const [refreshingTweets, setRefreshingTweets] = useState(false);
  const [tweetsError, setTweetsError] = useState<string | null>(null);
  const dexData = asPair(report?.dexData);

  /** Same as the sidebar: POST /api/reports/:id/refresh-tweets (X search only, no new report). */
  const refreshTweets = async () => {
    if (refreshingTweets || busy || !report?.id) return;
    setRefreshingTweets(true);
    setTweetsError(null);
    try {
      const res = await fetch(`/api/reports/${report.id}/refresh-tweets`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-id": userId },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
      await qc.invalidateQueries({ queryKey: ["reports", userId] });
      onRefetch();
    } catch {
      setTweetsError("Couldn't load posts from X. Please try again.");
    } finally {
      setRefreshingTweets(false);
    }
  };

  const tweets = () => {
    const list = report?.tweetsData;
    if (refreshingTweets || busy) {
      return (
        <div className="ss-tw-state" role="status">
          <span className="rx-spin" aria-hidden="true" />
          <p className="m-0">Loading posts from X…</p>
        </div>
      );
    }
    if (Array.isArray(list) && list.length > 0) return <ReportTweetCards tweets={list} />;
    return (
      <div className="ss-tw-state">
        {tweetsError ? <p className="m-0 rx-help rx-help--error">{tweetsError}</p> : null}
        <button
          type="button"
          onClick={refreshTweets}
          className="rx-btn rx-btn--report rx-btn--s"
          aria-label="Fetch the latest posts from X"
        >
          <IconRefresh size={13} />
          Generate
        </button>
      </div>
    );
  };

  const content = (title: string, lines: string[]) => {
    const t = title.toLowerCase();
    const body = lines.join("\n");
    if (t.includes("individual tweets") || t.includes("top tweets")) return tweets();
    if (t.includes("coin-o-metry")) return dexData ? <CoinOMetry dexData={dexData} /> : null;
    if (t.includes("safety analytics")) {
      if (!isBnb) return null;
      return (
        <>
          {renderScreenerReportMarkdown(body)}
          {report?.securityData ? (
            <div className="mt-2">
              <BirdeyeSafetyAnalyticsComponent data={report.securityData} />
            </div>
          ) : null}
        </>
      );
    }
    if (t.includes("holder analytics")) {
      if (!isBnb) return null;
      return (
        <>
          {renderScreenerReportMarkdown(body)}
          {report?.holdersData ? (
            <div className="mt-2">
              <HolderAnalyticsComponent data={report.holdersData} />
            </div>
          ) : null}
        </>
      );
    }
    return renderScreenerReportMarkdown(body);
  };

  return (
    <div className="ss-report">
      {sections.map(({ title, body, id }) => (
        <section
          key={id}
          id={id}
          className={`ss-sec${title.toLowerCase().includes("team updates") ? " ss-sec--gold" : ""}`}
        >
          <h2 className="ss-sec__title">
            <span className="ss-sec__text">{displayReportSectionTitle(title)}</span>
            {screenerReportSectionBadge(title)}
          </h2>
          <div className="ss-sec__body">{content(title, body)}</div>
        </section>
      ))}
    </div>
  );
}

/** The report while Rex Pilot writes it: the text so far with a caret, skeleton lines until it starts. */
export function StreamingReport({
  preamble,
  sections,
  dexData,
  isBnb,
  hasText,
}: {
  preamble: string;
  sections: RexReportSection[];
  dexData: DexScreenerPair | null;
  isBnb: boolean;
  hasText: boolean;
}) {
  if (!hasText) return <ReportSkeleton />;
  return (
    <div className="rp-stream" aria-live="off">
      {preamble ? (
        <div className="ss-stream__pre">
          {renderScreenerReportMarkdown(preamble)}
          {sections.length === 0 ? <span className="ss-caret" aria-hidden="true" /> : null}
        </div>
      ) : null}
      {sections.length > 0 ? (
        <RexPilotReportSectionsStream sections={sections} dexData={dexData} isBNBToken={isBnb} showTrailingCaret />
      ) : null}
    </div>
  );
}

export function ReportSkeleton({ widths = [42, 90, 76, 84, 38, 70, 82, 64] }: { widths?: number[] }) {
  return (
    <div className="rp-skel" aria-hidden="true">
      {widths.map((w, i) => (
        <div key={i} className="rx-skel" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}
