"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import clsx from "clsx";
import { syncEndlessAnimations } from "./liveTone";

/**
 * The RexScreener rows flowing from top to bottom (owner request: "constant flow of coins from top
 * to bottom", slightly fast, paused while the pointer is on the list).
 *
 * How: a transform conveyor, not a scrollTop loop. The rows sit in a clipping window
 * (`overflow-y: clip`, styles/pages/screener-live.css) that keeps its normal height in the list's
 * scroll area; inside it the track (the real rows) is moved down with translateY, and a copy of the
 * rows sits right above it, so the rows that leave at the bottom come back in at the top; after one
 * full set the offset wraps to 0, where the copy looks exactly like the real rows. The page's
 * scrollTop is never touched, so the page head / toolbar scroll away as before, the column header
 * stays sticky, manual scrolling works and the sideways-pinned token column still pins.
 *
 * The copy is aria-hidden and its controls are out of the tab order (TableRow `clone`), but it stays
 * clickable: a visible copied row works like the real one (same links and buttons).
 *
 * Paused: pointer over the rows (mouse / pen), keyboard focus in the rows (the conveyor goes back to 0
 * so focus is on what you see), a touch on the list (resumes 4 s after the last touch / scroll), a
 * wheel or drag scroll (resumes 1.2 s after), a hidden tab, an open popup or dialog, `hold` (e.g. a
 * token loading). Off: prefers-reduced-motion, `enabled` false (Golden / Pump views), or all rows fit
 * in the view without scrolling.
 */

/** Flow speed (px / s). "Slightly fast": a 25-row page takes ~45 s to go round. */
export const LIST_FLOW_SPEED = 34;
/** Resume after the last touch / touch scroll (phones have no hover). */
const TOUCH_RESUME_MS = 4000;
/** Resume after a wheel / scrollbar / programmatic scroll. */
const SCROLL_RESUME_MS = 1200;
/** Speed eases in / out over about this long (s). */
const EASE_S = 0.14;
/** Something on top of the page: the list holds still. */
const POPUP_SEL =
  '[aria-modal="true"], dialog[open], .rx-cf:not([hidden]), [aria-haspopup][aria-expanded="true"], [role="combobox"][aria-expanded="true"]';

/** A popup / dialog is open over the page (closed ones stay mounted inert, hidden or unrendered). */
function popupOpen(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(POPUP_SEL)) {
    if (el.closest('[inert], [aria-hidden="true"], [hidden]')) continue;
    if (!el.getClientRects().length) continue;
    // The report / Exchange side column docked next to the list (desktop) isn't on top of it; on
    // tablets and phones the same panel covers the list (position: fixed).
    if (el.matches("[data-rx-sidebar]") && getComputedStyle(el).position !== "fixed") continue;
    return true;
  }
  return false;
}

const reducedQuery = "(prefers-reduced-motion: reduce)";
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia?.(reducedQuery);
  mq?.addEventListener?.("change", cb);
  return () => mq?.removeEventListener?.("change", cb);
}
const getReduced = () => !!window.matchMedia?.(reducedQuery).matches;
const getReducedServer = () => true;

type Props = {
  /** The plain list (not the Golden / Pump views, not while loading or empty). */
  enabled: boolean;
  /** Hold still for now (a token loading, a page loading). */
  hold?: boolean;
  /** Page / sort / chain / search: start again from the top. */
  resetKey: string;
  /** The list's vertical scroll area (overflow check, scroll pauses). */
  scrollRef: RefObject<HTMLElement | null>;
  /** Other scrollers whose scrolling counts as the user handling the list (the sideways ones). */
  extraScrollRefs?: RefObject<HTMLElement | null>[];
  /** The rows; `clone` = the copy above the real rows. */
  children: (clone: boolean) => ReactNode;
};

export function ListFlow({
  enabled,
  hold = false,
  resetKey,
  scrollRef,
  extraScrollRefs,
  children,
}: Props) {
  const windowRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const reduced = useSyncExternalStore(subscribeReduced, getReduced, getReducedServer);
  const [overflows, setOverflows] = useState(false);
  const active = enabled && !reduced && overflows;

  const offsetRef = useRef(0);
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const extraRef = useRef(extraScrollRefs);
  extraRef.current = extraScrollRefs;

  // Off while every row fits in the view: nothing to flow.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const track = trackRef.current;
    if (!enabled || !scroller || !track || typeof ResizeObserver === "undefined") {
      setOverflows(false);
      return;
    }
    const check = () => {
      // the sticky column header takes ~40px of the view
      setOverflows(track.offsetHeight > scroller.clientHeight - 40);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(scroller);
    ro.observe(track);
    return () => ro.disconnect();
  }, [enabled, scrollRef]);

  // New page / order: start from the top.
  useLayoutEffect(() => {
    offsetRef.current = 0;
    const track = trackRef.current;
    if (track) track.style.transform = "";
  }, [resetKey]);

  useEffect(() => {
    const win = windowRef.current;
    const track = trackRef.current;
    const scroller = scrollRef.current;
    if (!active || !win || !track) {
      if (track) track.style.transform = "";
      if (win) win.dataset.flow = "off";
      return;
    }

    let setH = track.offsetHeight;
    const ro = new ResizeObserver(() => {
      setH = track.offsetHeight;
    });
    ro.observe(track);

    // already under a mouse pointer (e.g. the flow switching back on)
    let hovered = !!window.matchMedia?.("(hover: hover)").matches && win.matches(":hover");
    let focused = false;
    let touching = false;
    let touchMode = false;
    let resumeAt = 0;
    let popup = false;
    let popupCheckedAt = 0;
    let v = 0;
    let last = performance.now();
    let state = "";

    const setState = (s: string) => {
      if (s !== state) {
        state = s;
        win.dataset.flow = s;
      }
    };
    const place = () => {
      track.style.transform = `translate3d(0, ${offsetRef.current.toFixed(2)}px, 0)`;
    };
    place();

    const onEnter = (e: PointerEvent) => {
      if (e.pointerType !== "touch") hovered = true;
    };
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType !== "touch") hovered = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      touchMode = e.pointerType === "touch";
      if (touchMode) touching = true;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "mouse") touchMode = false;
    };
    const onTouchEnd = () => {
      if (!touching) return;
      touching = false;
      resumeAt = performance.now() + TOUCH_RESUME_MS;
    };
    const onScroll = () => {
      resumeAt = Math.max(
        resumeAt,
        performance.now() + (touchMode ? TOUCH_RESUME_MS : SCROLL_RESUME_MS),
      );
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      // Mouse clicks focus buttons too; only keyboard focus holds the list (and puts it back at 0,
      // where the focused control is where you see it).
      let keyboard = false;
      try {
        keyboard = !!t?.matches(":focus-visible");
      } catch {
        keyboard = false;
      }
      if (!keyboard) return;
      focused = true;
      offsetRef.current = 0;
      v = 0;
      place();
    };
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (!to || !win.contains(to)) focused = false;
    };
    const onVisibility = () => {
      last = performance.now();
    };

    win.addEventListener("pointerenter", onEnter);
    win.addEventListener("pointerleave", onLeave);
    win.addEventListener("focusin", onFocusIn);
    win.addEventListener("focusout", onFocusOut);
    const touchRoot = scroller ?? win;
    touchRoot.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onTouchEnd, { passive: true });
    window.addEventListener("pointercancel", onTouchEnd, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    const scrollers = [scroller, ...(extraRef.current ?? []).map((r) => r.current)].filter(
      (el): el is HTMLElement => !!el,
    );
    for (const el of scrollers) el.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (now - popupCheckedAt > 300) {
        popupCheckedAt = now;
        popup = popupOpen();
      }
      const paused =
        hovered ||
        focused ||
        touching ||
        popup ||
        holdRef.current ||
        document.hidden ||
        now < resumeAt;
      const target = paused ? 0 : LIST_FLOW_SPEED;
      v += (target - v) * Math.min(1, dt / EASE_S);
      if (paused && v < 0.6) v = 0;
      setState(paused ? "paused" : "running");
      if (v === 0 || setH <= 0) return;
      offsetRef.current = (offsetRef.current + v * dt) % setH;
      place();
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      win.removeEventListener("pointerenter", onEnter);
      win.removeEventListener("pointerleave", onLeave);
      win.removeEventListener("focusin", onFocusIn);
      win.removeEventListener("focusout", onFocusOut);
      touchRoot.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onTouchEnd);
      window.removeEventListener("pointercancel", onTouchEnd);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      for (const el of scrollers) el.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, scrollRef]);

  /* The live shine / running light only on rows in view (data-vis, screener-live.css): ~10 rows on
     screen instead of every row and its copy repainting each frame. Re-synced to the shared timeline
     when a row comes into view, so a row and its copy stay in step. */
  const ioRef = useRef<IntersectionObserver | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement;
          if (e.isIntersecting) {
            if (el.dataset.vis == null) {
              el.dataset.vis = "";
              syncEndlessAnimations(el);
            }
          } else if (el.dataset.vis != null) {
            delete el.dataset.vis;
          }
        }
      },
      { rootMargin: "80px 0px" },
    );
    ioRef.current = io;
    const watched = watchedRef.current;
    return () => {
      io.disconnect();
      watched.clear();
      ioRef.current = null;
    };
  }, []);
  const watchedRef = useRef(new Set<HTMLElement>());
  useEffect(() => {
    // after every render: watch the rows that are there now, let go of the ones that left
    const io = ioRef.current;
    const track = trackRef.current;
    if (!io || !track) return;
    const watched = watchedRef.current;
    for (const row of watched) {
      if (!row.isConnected) {
        io.unobserve(row);
        watched.delete(row);
      }
    }
    track.querySelectorAll<HTMLElement>(".rx-row").forEach((row) => {
      if (watched.has(row)) return;
      watched.add(row);
      io.observe(row);
    });
  });

  return (
    <div
      ref={windowRef}
      className={clsx("rx-flow w-full", active && "is-on")}
      data-flow={active ? "running" : "off"}
    >
      <div ref={trackRef} className="rx-flow__track">
        {active ? (
          <div className="rx-flow__copy" aria-hidden="true">
            {children(true)}
          </div>
        ) : null}
        {children(false)}
      </div>
    </div>
  );
}
