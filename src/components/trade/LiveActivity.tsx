"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserRound, X } from "lucide-react";
import { ACTIVITY_API, type LiveTrade, type LiveTradesResponse } from "@/lib/contracts/referrals";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import { activityHeldUntil, isOwnRecentTrade } from "@/lib/tradeCard";
import "@/styles/pages/trade-cards.css";

/**
 * Live activity (designer PR #7, design/js/universal.js RXActivity, css/app.css .tf): small pop-ups,
 * bottom left (above the tab bar on phones), with other traders' buys and sells on RaptorX.
 *
 * Real trades only, with no names (owner, 2026-12-07): "A trader bought $50 of VVV", a generic avatar
 * and the real time. From GET /api/activity/trades (anonymous, confirmed swaps of the last 6 hours); when
 * nobody traded, nothing shows. The trader's own swap isn't shown back to them, and pop-ups wait while
 * a trade card or a dialog is open. Hidden on the landing page, Claw AI and the account pages, and for
 * the rest of the visit once closed (sessionStorage "rx-feed-off", as in the design).
 */

const OFF_KEY = "rx-feed-off";
const FIRST_FETCH_MS = 4_000;
const FIRST_SHOW_MS = 6_000;
const POLL_MS = 30_000;
const SHOW_MS = 5_500;
const OUT_MS = 260;
/** Where the feed stays quiet (design: landing, claw, portfolio, referrals, settings). */
const QUIET = [/^\/$/, /^\/claw/, /^\/portfolio/, /^\/pnl/, /^\/auth/, /^\/phantom/, /^\/subscribe/, /^\/coming-soon/, /^\/stacks\/studio/];
const DIALOG_OPEN = '[aria-modal="true"], .pf-share, .rf-dlg';

const gap = () => 18_000 + Math.random() * 14_000;

/**
 * A dialog covering the page right now. Not every aria-modal element is one: RexScreener's side panel keeps
 * role="dialog" while it is a column beside the list on desktop (or hidden off-screen), so only shown ones
 * that are fixed overlays (themselves or inside one) count.
 */
function dialogOpen(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(DIALOG_OPEN)) {
    if (el.closest('[aria-hidden="true"], [inert]')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.left >= window.innerWidth) continue;
    for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
      if (getComputedStyle(n).position === "fixed") return true;
    }
  }
  return false;
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

export function LiveActivity() {
  const pathname = usePathname() ?? "/";
  const quiet = QUIET.some((r) => r.test(pathname));
  const [off, setOff] = useState(false);
  const [item, setItem] = useState<LiveTrade | null>(null);
  const [on, setOn] = useState(false);
  const seen = useRef(new Set<string>());
  const queue = useRef<LiveTrade[]>([]);
  const primed = useRef(false);
  const hideTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(OFF_KEY) === "1") setOff(true);
    } catch {
      /* storage blocked: the feed just shows */
    }
  }, []);

  // poll the latest trades (only where the feed can show)
  useEffect(() => {
    if (off || quiet) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const ctrl = new AbortController();
    const ingest = (trades: LiveTrade[]) => {
      const fresh = trades.filter((t) => !seen.current.has(t.key));
      fresh.forEach((t) => seen.current.add(t.key));
      // first load: the three newest; after that, every new one
      const pick = (primed.current ? fresh : fresh.slice(0, 3)).filter((t) => !isOwnRecentTrade(t.symbol, t.at));
      primed.current = true;
      queue.current = [...queue.current, ...pick].slice(-5);
    };
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch(ACTIVITY_API.trades, { signal: ctrl.signal, credentials: "omit" });
          if (res.ok) ingest(((await res.json()) as LiveTradesResponse).trades ?? []);
        } catch {
          /* offline or aborted: try again next time */
        }
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, primed.current ? POLL_MS : FIRST_FETCH_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [off, quiet]);

  // show one at a time, 18–32 s apart
  useEffect(() => {
    if (off || quiet) return;
    let timer: ReturnType<typeof setTimeout>;
    const show = (t: LiveTrade) => {
      hideTimers.current.forEach(clearTimeout);
      setItem(t);
      setOn(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)));
      hideTimers.current = [
        setTimeout(() => setOn(false), SHOW_MS),
        setTimeout(() => setItem(null), SHOW_MS + OUT_MS),
      ];
    };
    const tick = () => {
      const held = activityHeldUntil() - Date.now();
      if (held > 0) {
        timer = setTimeout(tick, held + 500);
        return;
      }
      if (document.visibilityState === "visible" && !dialogOpen()) {
        const next = queue.current.shift();
        if (next && !isOwnRecentTrade(next.symbol, next.at)) {
          show(next);
          timer = setTimeout(tick, gap());
          return;
        }
      }
      timer = setTimeout(tick, 3_000);
    };
    timer = setTimeout(tick, FIRST_SHOW_MS);
    return () => clearTimeout(timer);
  }, [off, quiet]);

  useEffect(() => () => hideTimers.current.forEach(clearTimeout), []);

  if (off || quiet || !item) return null;

  const buy = item.side !== "sell";
  const close = () => {
    setOff(true);
    try {
      sessionStorage.setItem(OFF_KEY, "1");
    } catch {
      /* storage blocked: hidden for this page view */
    }
  };

  return (
    <div className="tf-host">
      <div className={`tf tf--${buy ? "buy" : "sell"}${on ? " is-on" : ""}`}>
        {/* design: the token's page (token.html) */}
        <Link className="tf__link" href={hrefForScreenerToken("base", item.token)}>
          <span className="tf__av" aria-hidden="true">
            <UserRound className="size-4" />
          </span>
          <span className="tf__txt">
            <b>A trader</b> {buy ? "bought" : "sold"}{" "}
            <b className="rx-num tf__amt">${item.usd.toLocaleString("en-US")}</b> of <b>{item.symbol}</b>
            <small>{ago(item.at)} · on RaptorX</small>
          </span>
        </Link>
        <button className="tf__x" type="button" aria-label="Hide live trades" onClick={close}>
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
