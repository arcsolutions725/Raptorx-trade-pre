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

/**
 * The RexScreener rows flowing from top to bottom (owner request: "constant flow of coins from top
 * to bottom", slightly fast, paused while the pointer is on the list), and the shine wave over the
 * rows in view.
 *
 * Cost first: an earlier version moved the list from JavaScript on every frame, with a second copy of
 * every row and endless repainting effects, and froze the page. Now:
 *  - every real row has ONE transform animation (Web Animations API), so the browser's compositor
 *    moves it: no JavaScript, style, layout or paint per frame, and no copied rows;
 *  - the shine and the chart drawing are endless opacity / transform loops, one row a little after the
 *    other, only on rows in view (`data-vis`). They are Web Animations, not CSS animations, on purpose:
 *    CSS ones fire animation events that React listens to, which woke the page 60 times a second;
 *  - if frames still come in slowly on this device, the effects switch themselves off (first the
 *    wave, then the flow) for the rest of the tab's session.
 *
 * Conveyor: with total height L and the tallest row r, a row at `y` travels from -r to L - r and
 * starts over. The window is L - r tall and clips, so the jump back to the top happens just outside
 * it: 24 of 25 rows show, the 25th is on its way in. The page's scrollTop is never touched.
 *
 * Paused: pointer over the rows (mouse / pen), a touch on the list (resumes 4 s after the last touch /
 * scroll), a wheel or drag scroll (resumes 1.2 s after), a hidden tab, an open popup or dialog, `hold`
 * (e.g. a token loading). Keyboard focus in the rows stops it and puts every row back in its place.
 * Off: prefers-reduced-motion, `enabled` false (Golden / Pump views), or all rows fit in the view.
 */

/** Flow speed (px / s). "Slightly fast": a 25-row page takes ~50 s to go round. */
export const LIST_FLOW_SPEED = 34;
/** Resume after the last touch / touch scroll (phones have no hover). */
const TOUCH_RESUME_MS = 4000;
/** Resume after a wheel / scrollbar / programmatic scroll. */
const SCROLL_RESUME_MS = 1200;
/** Which rows are in view is looked up this often. */
const VIEW_MS = 500;
/** One shine / chart loop, and how much later each row and each figure in a row starts. */
const LOOP_MS = 4600;
const ROW_STEP_MS = 460;
const COL_STEP_MS = 110;
/** Shine: dark gold (the 0.77 of screener-live.css) to full strength and back, then rest. */
const SHINE_KF: Keyframe[] = [
  { opacity: 0.77, offset: 0, easing: "ease-in-out" },
  { opacity: 1, offset: 0.12, easing: "ease-in-out" },
  { opacity: 0.77, offset: 0.26 },
  { opacity: 0.77, offset: 1 },
];
/** Chart: the window slides in from the left while its content slides the other way, then rests. */
const DRAW_END = 0.56;
const drawKf = (from: string): Keyframe[] => [
  { transform: `translateX(${from})`, offset: 0 },
  { transform: "translateX(0)", offset: DRAW_END },
  { transform: "translateX(0)", offset: 1 },
];
const DRAW_WIN_KF = drawKf("-100%");
const DRAW_IN_KF = drawKf("100%");
/** Frame checks: first one, then every… */
const CHECK_FIRST_MS = 6000;
const CHECK_EVERY_MS = 45000;
const CHECK_SAMPLE_MS = 1500;
/** Median frame gaps: slower than 45 fps is "struggling", slower than 24 fps is "stop now". */
const SLOW_GAP_MS = 22;
const VERY_SLOW_GAP_MS = 42;
const LEVEL_KEY = "rx-flow-level";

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

/** 0 = flow + wave, 1 = flow only, 2 = off. */
type Level = 0 | 1 | 2;

function readLevel(): Level {
  try {
    const v = Number(sessionStorage.getItem(LEVEL_KEY));
    return v === 1 || v === 2 ? v : 0;
  } catch {
    return 0;
  }
}
function saveLevel(l: Level) {
  try {
    sessionStorage.setItem(LEVEL_KEY, String(l));
  } catch {
    /* storage blocked: this visit only */
  }
}

/** Median gap between frames over `ms` (null when the tab was hidden or too few frames came). */
function medianFrameGap(ms: number, alive: () => boolean): Promise<number | null> {
  return new Promise((resolve) => {
    const gaps: number[] = [];
    const t0 = performance.now();
    let last = 0;
    const frame = (t: number) => {
      if (!alive() || document.hidden) return resolve(null);
      if (last) gaps.push(t - last);
      last = t;
      if (performance.now() - t0 < ms) {
        requestAnimationFrame(frame);
        return;
      }
      if (!gaps.length) return resolve(null);
      gaps.sort((a, b) => a - b);
      resolve(gaps[gaps.length >> 1]);
    };
    requestAnimationFrame(frame);
  });
}

const rowsOf = (track: HTMLElement) =>
  Array.from(track.children).filter((el) => el.classList.contains("rx-row")) as HTMLElement[];

type Conveyor = {
  rows: HTMLElement[];
  ys: number[];
  /** Full cycle (px) and the tallest row (px). */
  L: number;
  r: number;
  T: number;
  anims: Animation[];
};

/** Distance travelled so far (px, 0…L). */
function conveyorOffset(c: Conveyor): number {
  const t = Number(c.anims[0]?.currentTime ?? 0);
  const o = ((t / c.T) * c.L - c.ys[0] - c.r) % c.L;
  return o < 0 ? o + c.L : o;
}

function buildConveyor(track: HTMLElement, offset: number): Conveyor | null {
  const rows = rowsOf(track);
  if (rows.length < 3 || typeof rows[0].animate !== "function") return null;
  // reads first, then writes: one layout
  const ys = rows.map((el) => el.offsetTop);
  const r = Math.ceil(Math.max(...rows.map((el) => el.offsetHeight)));
  const L = track.offsetHeight;
  if (L <= r * 2) return null;
  const T = (L / LIST_FLOW_SPEED) * 1000;
  const anims = rows.map((el, i) => {
    const a = el.animate(
      [
        { transform: `translateY(${-r - ys[i]}px)` },
        { transform: `translateY(${L - r - ys[i]}px)` },
      ],
      { duration: T, iterations: Infinity },
    );
    a.currentTime = ((offset + ys[i] + r) / L) * T;
    return a;
  });
  return { rows, ys, L, r, T, anims };
}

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
  /** The rows (`.rx-row`, direct children). */
  children: ReactNode;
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
  const [level, setLevel] = useState<Level>(0);
  useEffect(() => setLevel(readLevel()), []);

  const lively = enabled && !reduced && level < 2;
  const active = lively && overflows;

  const conveyorRef = useRef<Conveyor | null>(null);
  const offsetRef = useRef(0);
  const holdRef = useRef(hold);
  const extraRef = useRef(extraScrollRefs);
  /** Re-evaluates pause / play; set while the flow is on. */
  const updateRef = useRef<(() => void) | null>(null);
  /** Rebuilds the conveyor from the rows now in the list; set while the flow is on. */
  const rebuildRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    extraRef.current = extraScrollRefs;
    holdRef.current = hold;
    updateRef.current?.();
  });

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
      rebuildRef.current?.();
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
    if (conveyorRef.current) {
      conveyorRef.current.anims.forEach((a) => a.cancel());
      conveyorRef.current = null;
      rebuildRef.current?.();
    }
  }, [resetKey]);

  /* ---------------- flow ---------------- */
  useEffect(() => {
    const win = windowRef.current;
    const track = trackRef.current;
    const scroller = scrollRef.current;
    if (!active || !win || !track) return;

    let hovered = !!window.matchMedia?.("(hover: hover)").matches && win.matches(":hover");
    let focused = false;
    let touching = false;
    let touchMode = false;
    let popup = false;
    let resumeAt = 0;
    let resumeTimer = 0;
    let paused: boolean | null = null;

    const drop = () => {
      const c = conveyorRef.current;
      if (!c) return;
      offsetRef.current = conveyorOffset(c);
      c.anims.forEach((a) => a.cancel());
      conveyorRef.current = null;
    };

    const update = () => {
      const now = performance.now();
      const next =
        hovered || touching || popup || holdRef.current || document.hidden || now < resumeAt;
      if (now < resumeAt) {
        window.clearTimeout(resumeTimer);
        resumeTimer = window.setTimeout(update, resumeAt - now + 10);
      }
      const c = conveyorRef.current;
      if (!c || next === paused) return;
      paused = next;
      win.dataset.flow = next ? "paused" : "running";
      if (next) {
        c.anims.forEach((a) => a.pause());
      } else {
        // same distance for every row, so they can't drift apart over many pauses
        const o = conveyorOffset(c);
        c.anims.forEach((a, i) => {
          a.currentTime = ((o + c.ys[i] + c.r) / c.L) * c.T;
          a.play();
        });
      }
    };

    const build = () => {
      drop();
      if (focused) return;
      const c = buildConveyor(track, offsetRef.current);
      conveyorRef.current = c;
      win.style.height = c ? `${c.L - c.r}px` : "";
      win.classList.toggle("is-on", !!c);
      paused = null;
      update();
    };
    rebuildRef.current = () => {
      const c = conveyorRef.current;
      const rows = rowsOf(track);
      // same rows, same order, same height: leave it running
      if (
        c &&
        c.rows.length === rows.length &&
        c.rows.every((el, i) => el === rows[i]) &&
        Math.abs(c.L - track.offsetHeight) < 1
      ) {
        return;
      }
      build();
    };
    updateRef.current = update;
    build();

    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      hovered = true;
      update();
    };
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      hovered = false;
      update();
    };
    const onPointerDown = (e: PointerEvent) => {
      touchMode = e.pointerType === "touch";
      if (!touchMode) return;
      touching = true;
      update();
    };
    const onTouchEnd = () => {
      if (!touching) return;
      touching = false;
      resumeAt = performance.now() + TOUCH_RESUME_MS;
      update();
    };
    const onScroll = () => {
      resumeAt = Math.max(
        resumeAt,
        performance.now() + (touchMode ? TOUCH_RESUME_MS : SCROLL_RESUME_MS),
      );
      update();
    };
    const onFocusIn = (e: FocusEvent) => {
      // Mouse clicks focus buttons too; only keyboard focus stops the list, with every row back in
      // its own place so the focus is where you see it.
      let keyboard = false;
      try {
        keyboard = !!(e.target as HTMLElement | null)?.matches(":focus-visible");
      } catch {
        keyboard = false;
      }
      if (!keyboard || focused) return;
      focused = true;
      drop();
      offsetRef.current = 0;
      win.style.height = "";
      win.classList.remove("is-on");
      win.dataset.flow = "paused";
    };
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (!focused || (to && win.contains(to))) return;
      focused = false;
      build();
    };
    const onVisibility = () => update();

    win.addEventListener("pointerenter", onEnter);
    win.addEventListener("pointerleave", onLeave);
    win.addEventListener("focusin", onFocusIn);
    win.addEventListener("focusout", onFocusOut);
    const touchRoot = scroller ?? win;
    touchRoot.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    window.addEventListener("pointerup", onTouchEnd, { passive: true });
    window.addEventListener("pointercancel", onTouchEnd, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    const scrollers = [scroller, ...(extraRef.current ?? []).map((r) => r.current)].filter(
      (el): el is HTMLElement => !!el,
    );
    for (const el of scrollers) el.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    const popupTimer = window.setInterval(() => {
      if (document.hidden) return;
      const open = popupOpen();
      if (open !== popup) {
        popup = open;
        update();
      }
    }, 400);

    return () => {
      window.clearInterval(popupTimer);
      window.clearTimeout(resumeTimer);
      rebuildRef.current = null;
      updateRef.current = null;
      drop();
      win.style.height = "";
      win.classList.remove("is-on");
      win.dataset.flow = "off";
      win.removeEventListener("pointerenter", onEnter);
      win.removeEventListener("pointerleave", onLeave);
      win.removeEventListener("focusin", onFocusIn);
      win.removeEventListener("focusout", onFocusOut);
      touchRoot.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointerup", onTouchEnd);
      window.removeEventListener("pointercancel", onTouchEnd);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      for (const el of scrollers) el.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, scrollRef]);

  // A refresh can reorder, add or drop rows.
  useLayoutEffect(() => {
    rebuildRef.current?.();
  });

  /* ---------------- shine + chart loops on the rows in view, one row after the other ---------------- */
  const wave = lively && level === 0;
  /** A render may have changed tones or rows: look again at the next turn. */
  const waveDirtyRef = useRef(false);
  useEffect(() => {
    waveDirtyRef.current = true;
  });
  useEffect(() => {
    const win = windowRef.current;
    const track = trackRef.current;
    const scroller = scrollRef.current;
    if (!wave || !win || !track || !scroller) return;

    const t0 = performance.now();
    const running = new Map<HTMLElement, Map<Element, Animation>>();
    const start = (el: HTMLElement, kf: Keyframe[], phase: number) => {
      const an = el.animate(kf, { duration: LOOP_MS, iterations: Infinity });
      // one shared clock, so rows that come into view later keep their place in the wave
      const t = (performance.now() - t0 - phase) % LOOP_MS;
      an.currentTime = t < 0 ? t + LOOP_MS : t;
      return an;
    };
    const stop = (row: HTMLElement) => {
      running.get(row)?.forEach((an) => an.cancel());
      running.delete(row);
    };
    const sync = (row: HTMLElement, index: number) => {
      const have = running.get(row) ?? new Map<Element, Animation>();
      running.set(row, have);
      const want = row.querySelectorAll<HTMLElement>(
        ".rx-live.is-flat, .rx-spark__win, .rx-spark__in",
      );
      const keep = new Set<Element>(want);
      for (const [el, an] of have) {
        if (keep.has(el)) continue;
        an.cancel();
        have.delete(el);
      }
      const rowPhase = index * ROW_STEP_MS;
      want.forEach((el) => {
        if (have.has(el)) return;
        if (el.classList.contains("rx-live")) {
          const col = Number(el.style.getPropertyValue("--c")) || 0;
          have.set(el, start(el, SHINE_KF, rowPhase + col * COL_STEP_MS));
        } else {
          const kf = el.classList.contains("rx-spark__win") ? DRAW_WIN_KF : DRAW_IN_KF;
          have.set(el, start(el, kf, rowPhase));
        }
      });
    };
    const look = () => {
      if (document.hidden) return;
      const dirty = waveDirtyRef.current;
      waveDirtyRef.current = false;
      for (const row of running.keys()) if (!row.isConnected) stop(row);
      // which rows are in view: from the known positions, one rect read for the window and the view
      const top = win.getBoundingClientRect().top;
      const view = scroller.getBoundingClientRect();
      const c = conveyorRef.current;
      const rows = c ? c.rows : rowsOf(track);
      const o = c ? conveyorOffset(c) : 0;
      rows.forEach((row, i) => {
        const y = top + (c ? ((c.ys[i] + o + c.r) % c.L) - c.r : row.offsetTop);
        const inView = y > view.top - 90 && y < view.bottom + 30;
        if (inView) {
          if (row.dataset.vis == null) row.dataset.vis = "";
          if (dirty || !running.has(row)) sync(row, i);
        } else {
          if (row.dataset.vis != null) delete row.dataset.vis;
          if (running.has(row)) stop(row);
        }
      });
    };
    look();
    const timer = window.setInterval(look, VIEW_MS);
    return () => {
      window.clearInterval(timer);
      for (const row of [...running.keys()]) stop(row);
      track.querySelectorAll<HTMLElement>(".rx-row[data-vis]").forEach((el) => {
        delete el.dataset.vis;
      });
    };
  }, [wave, scrollRef]);

  /* ---------------- frame check: effects that slow this device down switch themselves off ---------------- */
  useEffect(() => {
    if (!lively) return;
    let alive = true;
    let timer = 0;
    const isAlive = () => alive;
    const stepDown = () => {
      setLevel((l) => {
        const n = Math.min(2, l + 1) as Level;
        saveLevel(n);
        return n;
      });
    };
    const check = async () => {
      const win = windowRef.current;
      const running = win?.dataset.flow === "running" || !active;
      const gap = running ? await medianFrameGap(CHECK_SAMPLE_MS, isAlive) : null;
      if (!alive) return;
      if (gap != null && gap > VERY_SLOW_GAP_MS) {
        stepDown();
        return;
      }
      if (gap != null && gap > SLOW_GAP_MS && win) {
        // Slow: is it the effects? Hold them for a moment and compare.
        const anims = win.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
        anims.forEach((a) => a.pause());
        const without = await medianFrameGap(CHECK_SAMPLE_MS, isAlive);
        anims.forEach((a) => {
          if (a.playState === "paused") a.play();
        });
        if (!alive) return;
        if (without != null && gap > without * 1.3) {
          stepDown();
          return;
        }
      }
      timer = window.setTimeout(check, CHECK_EVERY_MS);
    };
    timer = window.setTimeout(check, CHECK_FIRST_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [lively, level, active]);

  return (
    <div ref={windowRef} className={clsx("rx-flow w-full")} data-flow="off" data-level={level}>
      <div ref={trackRef} className="rx-flow__track">
        {children}
      </div>
    </div>
  );
}
