"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Clock, FileText, RefreshCw, Search } from "lucide-react";
import { useReports } from "@/hooks/useReports";
import { useRegenerateReport } from "@/hooks/useRegenerateReport";
import { ReportCache } from "@/lib/storage/reportCache";
import { REX_SCREENER_ALL_HREF } from "@/lib/rexscreenerRoutes";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { showErrorNotification } from "@/components/ui/notification";
import {
  ReportIcon,
  buildReportHistoryItem,
  longDate,
  shortDate,
  type ReportHistoryItem,
  type ReportKindFilter,
} from "@/app/(rexscreener)/_components/rexchat/ReportHistoryView";
import { HubShell, HubSignedOut } from "./HubShell";
import { usePortfolioUser } from "./usePortfolioData";

type AnyRecord = Record<string, unknown>;

const KINDS: { key: ReportKindFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "token", label: "Token reports" },
  { key: "market", label: "Prediction reports" },
];

/**
 * The full report this browser already has (opened before), for the token's image and chain:
 * GET /api/reports lists reports without their DexScreener pair (same lookup as the history drawer).
 */
function readCachedReport(
  queryClient: ReturnType<typeof useQueryClient>,
  userId: string,
  reportId: string,
): AnyRecord | null {
  const fromQuery = queryClient.getQueryData(["report", userId, reportId]);
  if (fromQuery && typeof fromQuery === "object") return fromQuery as AnyRecord;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ReportCache.keys.report(userId, reportId));
    if (!raw) return null;
    const data = JSON.parse(raw)?.data;
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

const timeOf = (v: string | Date) => (v instanceof Date ? v : new Date(v)).getTime() || 0;

/** The search match in gold (design: pages.js `mark`). */
function Marked({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="hh-mark">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/**
 * Report history (design/history.html), the third tab of the account section: the signed-in
 * user's generated reports (GET /api/reports, the history drawer's data), with the kind tabs,
 * search, Open (the token's Full Report or the market's page) and Regenerate.
 */
export default function HistoryPageView() {
  const { authenticated, ready, user, loading: userLoading } = usePortfolioUser();
  const userId = user?.id;
  const queryClient = useQueryClient();

  // "all" on the list endpoint returns token reports only, so each kind is asked for on its own
  const tokenQ = useReports(userId, "crypto");
  const marketQ = useReports(userId, "market");

  const [regenId, setRegenId] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (doneTimer.current) clearTimeout(doneTimer.current);
  }, []);

  const raw = useMemo(() => {
    const seen = new Set<string>();
    return [...((tokenQ.data ?? []) as AnyRecord[]), ...((marketQ.data ?? []) as AnyRecord[])].filter((r) => {
      const id = String(r.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [tokenQ.data, marketQ.data]);

  const items = useMemo<ReportHistoryItem[]>(() => {
    if (!userId) return [];
    return raw
      .map((r) => buildReportHistoryItem(r, readCachedReport(queryClient, userId, String(r.id))))
      .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt));
  }, [raw, userId, queryClient]);

  const { regenerateReport } = useRegenerateReport({ userId });
  const regenerate = useCallback(
    async (id: string) => {
      if (regenId) return;
      const report = raw.find((r) => String(r.id) === id);
      setRegenId(id);
      setDoneId(null);
      try {
        // same call as the history drawer (streams, so a long regeneration doesn't time out)
        await regenerateReport({
          reportId: id,
          streamContractAddress: typeof report?.contractAddress === "string" ? report.contractAddress : null,
        });
        setDoneId(id);
        if (doneTimer.current) clearTimeout(doneTimer.current);
        doneTimer.current = setTimeout(() => setDoneId(null), 2500);
        void tokenQ.refetch();
        void marketQ.refetch();
      } catch (err) {
        showErrorNotification(
          "Couldn't regenerate the report",
          err instanceof Error ? err.message : "Try again in a moment.",
        );
      } finally {
        setRegenId(null);
      }
    },
    [regenId, raw, regenerateReport, tokenQ, marketQ],
  );

  const signedOut = ready && !authenticated;
  const loading = !signedOut && (userLoading || (!!userId && (tokenQ.isLoading || marketQ.isLoading)));
  // signed in, but the account lookup came back empty: nothing to list reports for
  const noUser = !signedOut && ready && authenticated && !userLoading && !userId;
  const failed = noUser || (!!userId && !loading && (tokenQ.isError || marketQ.isError));

  return (
    <HubShell
      active="history"
      crumb={{ href: REX_SCREENER_ALL_HREF, label: "RexScreener" }}
      current="Report history"
      busy={loading}
    >
      <div className="page-head">
        <div className="page-head__title">
          <span className="rx-eyebrow">Rex Pilot</span>
          <h1 className="pf-h1">Report history</h1>
          <p className="pf-lede">Every token and prediction report generated, newest first.</p>
        </div>
      </div>

      {signedOut ? (
        <HubSignedOut
          id="historySignedOut"
          icon={<FileText className="size-7 text-rx-gold" aria-hidden="true" />}
          title="Log in to see your report history"
          onLogin={() => requestShellAction("account")}
        >
          Every token and prediction report you generate, newest first, ready to open again.
        </HubSignedOut>
      ) : (
        <HistoryBoard
          items={items}
          loading={loading}
          failed={failed}
          onRetry={() => {
            void tokenQ.refetch();
            void marketQ.refetch();
          }}
          regenId={regenId}
          doneId={doneId}
          onRegenerate={(id) => void regenerate(id)}
        />
      )}
    </HubShell>
  );
}

/**
 * Report history board (design/history.html): kind tabs, search and count in the bar, then the
 * table on desktop and record cards below 1024px. Presentation only; HistoryPageView feeds it.
 */
export function HistoryBoard({
  items,
  loading,
  failed,
  onRetry,
  regenId,
  doneId,
  onRegenerate,
}: {
  /** Every report, newest first. */
  items: ReportHistoryItem[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  regenId: string | null;
  doneId: string | null;
  onRegenerate: (id: string) => void;
}) {
  const listId = useId();
  const [kind, setKind] = useState<ReportKindFilter>("all");
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => items.filter((it) => (kind === "all" || it.kind === kind) && (!q || it.search.includes(q))),
    [items, kind, q],
  );
  const n = shown.length;

  const regenButton = (it: ReportHistoryItem, big?: boolean) => {
    const busy = regenId === it.id;
    const done = doneId === it.id;
    return (
      <button
        className={`rx-icon-btn panel-ctl hh-regen${done ? " is-done" : ""}`}
        type="button"
        onClick={() => onRegenerate(it.id)}
        disabled={!!regenId}
        aria-busy={busy || undefined}
        aria-label={busy ? `Regenerating ${it.title}` : `Regenerate ${it.title}`}
        title={busy ? "Regenerating…" : done ? "Regenerated" : "Regenerate"}
      >
        {busy ? (
          <span className="rx-spin" aria-hidden="true" />
        ) : done ? (
          <Check className={big ? "size-[15px]" : "size-[13px]"} aria-hidden="true" />
        ) : (
          <RefreshCw className={big ? "size-[15px]" : "size-[13px]"} aria-hidden="true" />
        )}
      </button>
    );
  };

  const kindBadge = (it: ReportHistoryItem, long: boolean) => (
    <span className={`rx-badge ${it.kind === "token" ? "rx-badge--gold" : "rx-badge--neutral"}`}>
      {it.kind === "token" ? "Token" : "Prediction"}
      {long ? " report" : ""}
    </span>
  );

  const name = (it: ReportHistoryItem, card?: boolean): ReactNode => (
    <Link className={`h-name${card ? " rc__name" : ""}`} href={it.href}>
      <ReportIcon icon={it.icon} />
      <span>
        <b>
          <Marked text={it.title} q={q} />
        </b>
        {it.subtitle ? <small>{it.subtitle}</small> : null}
      </span>
    </Link>
  );

  return (
    <section className="rx-raised board dt hh-board" aria-label="Reports">
      <div className="dt-bar">
        <div className="rx-tabs hh-tabs" role="tablist" aria-label="Report kind">
          {KINDS.map((t) => (
            <button
              key={t.key}
              className={`rx-tab${kind === t.key ? " is-active" : ""}`}
              role="tab"
              type="button"
              aria-selected={kind === t.key}
              aria-controls={listId}
              onClick={() => setKind(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="dt-bar__right">
          <label className="rx-input hh-search">
            <Search className="size-3.5" aria-hidden="true" />
            <span className="sr-only">Search report history</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by ticker or market"
              autoComplete="off"
            />
          </label>
          <span className="hh-count rx-num" aria-live="polite">
            {loading ? "Loading…" : `${n} report${n === 1 ? "" : "s"}`}
          </span>
        </div>
      </div>

      <div id={listId} role="tabpanel" aria-label={KINDS.find((t) => t.key === kind)?.label}>
        {loading ? (
          <div className="pf-skel-list" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="rx-skel" />
            ))}
          </div>
        ) : failed && items.length === 0 ? (
          <div className="pf-none" role="alert">
            <p>Your reports didn&apos;t load. Try again in a moment.</p>
            <button
              className="rx-btn rx-btn--secondary rx-btn--s"
              type="button"
              onClick={onRetry}
            >
              Try again
            </button>
          </div>
        ) : n === 0 ? (
          <div className="empty hh-empty">
            <Clock className="size-[22px] text-rx-gold-hi" aria-hidden="true" />
            <b>{items.length ? "No reports match" : "No reports yet"}</b>
            <p>
              {items.length
                ? "Try another ticker or market name, or generate a new report from RexScreener."
                : "Generate a report on any token or prediction market and it shows up here."}
            </p>
            <Link className="rx-btn rx-btn--secondary rx-btn--s" href={REX_SCREENER_ALL_HREF}>
              Open RexScreener
            </Link>
          </div>
        ) : (
          <div className="board__scroll">
            {failed ? (
              <p className="hh-note" role="status">
                Some reports didn&apos;t load.{" "}
                <button
                  type="button"
                  onClick={onRetry}
                >
                  Try again
                </button>
              </p>
            ) : null}
            <table className="h-table hh-table">
              <thead>
                <tr>
                  <th scope="col">Report</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Source</th>
                  <th scope="col">Last generated</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((it) => (
                  <tr key={it.id}>
                    <td>{name(it)}</td>
                    <td>{kindBadge(it, true)}</td>
                    <td className="td-muted">{it.source}</td>
                    <td className="rx-num td-muted">{longDate(new Date(it.updatedAt))}</td>
                    <td>
                      <div className="h-acts">
                        <Link className="rx-btn rx-btn--secondary rx-btn--s" href={it.href}>
                          Open<span className="sr-only"> {it.title}</span>
                        </Link>
                        {regenButton(it)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="h-list rc-list" aria-label="Reports">
              {shown.map((it) => (
                <li key={it.id} className="rc">
                  <div className="rc__head">
                    {name(it, true)}
                    {kindBadge(it, false)}
                  </div>
                  <dl className="rc__stats hh-stats">
                    <div>
                      <dt>Source</dt>
                      <dd>{it.source}</dd>
                    </div>
                    <div>
                      <dt>Generated</dt>
                      <dd className="rx-num">{shortDate(new Date(it.updatedAt))}</dd>
                    </div>
                  </dl>
                  <div className="rc__foot">
                    <Link className="rx-btn rx-btn--secondary rx-btn--s hh-open" href={it.href}>
                      Open report<span className="sr-only"> {it.title}</span>
                    </Link>
                    {regenButton(it, true)}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
