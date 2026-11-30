"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

/**
 * What keeps running in the live lists: the dark-gold shine over unchanged figures and the trend lines
 * being redrawn, one row a little after the other, only on the items in view (`data-vis`).
 *
 * They are endless opacity / transform loops made with the Web Animations API, not CSS animations, on
 * purpose: the compositor runs them without waking the page, while CSS ones fire animation events that
 * React listens to (that woke the page 60 times a second and, with the old repainting effects, froze it).
 * If frames still come in slowly on this device, `useLiveLevel` switches them off.
 */

/** Which items are in view is looked up this often. */
const VIEW_MS = 500;
/** One shine / chart loop, and how much later each item and each figure in it starts. */
const LOOP_MS = 4600;
const ITEM_STEP_MS = 460;
const COL_STEP_MS = 110;
/** Shine: dark gold (the 0.77 of screener-live.css) to full strength and back, then rest. */
const SHINE_KF: Keyframe[] = [
  { opacity: 0.77, offset: 0, easing: "ease-in-out" },
  { opacity: 1, offset: 0.12, easing: "ease-in-out" },
  { opacity: 0.77, offset: 0.26 },
  { opacity: 0.77, offset: 1 },
];
/** Chart: the window slides in from the left while its content slides the other way, then rests. */
const drawKf = (from: string): Keyframe[] => [
  { transform: `translateX(${from})`, offset: 0 },
  { transform: "translateX(0)", offset: 0.56 },
  { transform: "translateX(0)", offset: 1 },
];
const DRAW_WIN_KF = drawKf("-100%");
const DRAW_IN_KF = drawKf("100%");
const LOOPED = ".rx-live.is-flat, .rx-spark__win, .rx-spark__in";

const reducedQuery = "(prefers-reduced-motion: reduce)";
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia?.(reducedQuery);
  mq?.addEventListener?.("change", cb);
  return () => mq?.removeEventListener?.("change", cb);
}
/** prefers-reduced-motion (true on the server, so nothing moves before we know). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => !!window.matchMedia?.(reducedQuery).matches,
    () => true,
  );
}

/**
 * Runs the loops on `itemSelector` items under `rootRef` while they are in view of `scrollRef`, and marks
 * those items `data-vis`.
 */
export function useLiveWave(
  rootRef: RefObject<HTMLElement | null>,
  scrollRef: RefObject<HTMLElement | null>,
  itemSelector: string,
  enabled: boolean,
) {
  /** A render may have changed tones or items: look again. */
  const syncRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    syncRef.current?.();
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;

    const t0 = performance.now();
    const running = new Map<HTMLElement, Map<Element, Animation>>();
    let dirty = false;

    const start = (el: HTMLElement, kf: Keyframe[], phase: number) => {
      const an = el.animate(kf, { duration: LOOP_MS, iterations: Infinity });
      // one shared clock, so items that come into view later keep their place in the wave
      const t = (performance.now() - t0 - phase) % LOOP_MS;
      an.currentTime = t < 0 ? t + LOOP_MS : t;
      return an;
    };
    const stop = (item: HTMLElement) => {
      running.get(item)?.forEach((an) => an.cancel());
      running.delete(item);
    };
    const run = (item: HTMLElement, index: number) => {
      const have = running.get(item) ?? new Map<Element, Animation>();
      running.set(item, have);
      const want = item.querySelectorAll<HTMLElement>(LOOPED);
      const keep = new Set<Element>(want);
      for (const [el, an] of have) {
        if (keep.has(el)) continue;
        an.cancel();
        have.delete(el);
      }
      const phase = index * ITEM_STEP_MS;
      want.forEach((el) => {
        if (have.has(el)) return;
        if (el.classList.contains("rx-live")) {
          const col = Number(el.style.getPropertyValue("--c")) || 0;
          have.set(el, start(el, SHINE_KF, phase + col * COL_STEP_MS));
        } else {
          const kf = el.classList.contains("rx-spark__win") ? DRAW_WIN_KF : DRAW_IN_KF;
          have.set(el, start(el, kf, phase));
        }
      });
    };
    /* Looked up by position, not with an IntersectionObserver: the rows move on the compositor, which
       makes no main-thread frames for an observer to run in. */
    const look = () => {
      if (document.hidden) return;
      const fresh = dirty;
      dirty = false;
      for (const item of [...running.keys()]) if (!item.isConnected) stop(item);
      const view = scrollRef.current?.getBoundingClientRect();
      const top = (view?.top ?? 0) - 60;
      const bottom = (view?.bottom ?? window.innerHeight) + 60;
      const items = Array.from(root.querySelectorAll<HTMLElement>(itemSelector));
      const rects = items.map((el) => el.getBoundingClientRect());
      items.forEach((item, i) => {
        if (rects[i].bottom > top && rects[i].top < bottom) {
          if (item.dataset.vis == null) item.dataset.vis = "";
          if (fresh || !running.has(item)) run(item, i);
        } else {
          if (item.dataset.vis != null) delete item.dataset.vis;
          if (running.has(item)) stop(item);
        }
      });
    };
    look();
    const timer = window.setInterval(look, VIEW_MS);
    syncRef.current = () => {
      dirty = true;
    };
    return () => {
      syncRef.current = null;
      window.clearInterval(timer);
      for (const item of [...running.keys()]) stop(item);
      root.querySelectorAll<HTMLElement>("[data-vis]").forEach((el) => {
        delete el.dataset.vis;
      });
    };
  }, [enabled, itemSelector, rootRef, scrollRef]);
}

/* ---------------- frame check: effects that slow this device down switch themselves off ---------------- */

/** 0 = everything, 1 = no loops, 2 = no flow and no sliding either (rows change places at once). */
export type LiveLevel = 0 | 1 | 2;

const LEVEL_KEY = "rx-live-level";
/** How long a step down lasts: one slow moment must not switch the list off for the whole visit. */
const LEVEL_KEEP_MS = 5 * 60_000;
const CHECK_FIRST_MS = 6000;
const CHECK_EVERY_MS = 45000;
const CHECK_SAMPLE_MS = 1500;
/** Median frame gaps: slower than 45 fps (and uneven) or than 24 fps is worth a comparison. */
const SLOW_GAP_MS = 22;
const VERY_SLOW_GAP_MS = 42;
/** Frames this close to each other came evenly. */
const EVEN_SPREAD_MS = 6;
/** The trader is scrolling or touching the list: look again this much later. */
const CHECK_BUSY_MS = 4000;

/** The shine / chart loops running under `root` (not the flow, not a row's slide). */
function runningLoops(root: HTMLElement | null): Animation[] {
  if (!root) return [];
  return root.getAnimations({ subtree: true }).filter((a) => {
    const el = (a.effect as KeyframeEffect | null)?.target;
    return a.playState === "running" && !!el?.matches(LOOPED);
  });
}

function readLevel(): LiveLevel {
  try {
    const [v, at] = (sessionStorage.getItem(LEVEL_KEY) ?? "").split("@").map(Number);
    if (!(Date.now() - at < LEVEL_KEEP_MS)) return 0;
    return v === 1 || v === 2 ? v : 0;
  } catch {
    return 0;
  }
}
function saveLevel(l: LiveLevel) {
  try {
    sessionStorage.setItem(LEVEL_KEY, `${l}@${Date.now()}`);
  } catch {
    /* storage blocked: this visit only */
  }
}

/**
 * Median gap between frames over `ms`, and whether they came evenly (null when the tab was hidden or too few
 * frames came). Even slow frames are a limit of the screen (iPhone Low Power Mode draws 30 a second), not a
 * device that can't keep up.
 */
function frameGaps(ms: number, alive: () => boolean): Promise<{ median: number; even: boolean } | null> {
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
      const at = (q: number) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))];
      resolve({ median: at(0.5), even: at(0.9) - at(0.1) < EVEN_SPREAD_MS });
    };
    requestAnimationFrame(frame);
  });
}

/**
 * How much of the live effects this device gets (a step down is kept for a few minutes, also across pages).
 * `tools` (the flowing list): `busy` = don't measure now; `suspend` = hold the list still for a comparison.
 * The flow's animations are never paused from here: they all hang on one clock (liveConveyor), and pausing
 * them one by one left the rows out of line.
 */
export function useLiveLevel(
  rootRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  tools?: { busy: () => boolean; suspend: (on: boolean) => void },
): LiveLevel {
  const [level, setLevel] = useState<LiveLevel>(0);
  useEffect(() => setLevel(readLevel()), []);

  useEffect(() => {
    if (level === 0) return;
    const t = window.setTimeout(() => setLevel(0), LEVEL_KEEP_MS);
    return () => window.clearTimeout(t);
  }, [level]);

  useEffect(() => {
    if (!enabled || level === 2) return;
    let alive = true;
    let timer = 0;
    let compared = false;
    const isAlive = () => alive;
    const stepDown = () => {
      const n = Math.min(2, level + 1) as LiveLevel;
      saveLevel(n);
      setLevel(n);
    };
    const check = async () => {
      if (tools?.busy()) {
        timer = window.setTimeout(check, CHECK_BUSY_MS);
        return;
      }
      const now = await frameGaps(CHECK_SAMPLE_MS, isAlive);
      if (!alive) return;
      // (a scroll that began meanwhile says nothing about the effects)
      const slow = now && (now.median > VERY_SLOW_GAP_MS || (now.median > SLOW_GAP_MS && !now.even));
      if (slow && !compared && !tools?.busy()) {
        // Slow: is it the list? Hold it for a moment and compare (once: it can be seen). A device that is
        // just as slow without it gains nothing from a list that stands still.
        compared = true;
        const loops = runningLoops(rootRef.current);
        loops.forEach((a) => a.pause());
        tools?.suspend(true);
        const without = await frameGaps(CHECK_SAMPLE_MS, isAlive);
        loops.forEach((a) => {
          if (a.playState === "paused") a.play();
        });
        tools?.suspend(false);
        if (!alive) return;
        if (without && now.median > without.median * 1.3) return stepDown();
      }
      timer = window.setTimeout(check, CHECK_EVERY_MS);
    };
    timer = window.setTimeout(check, CHECK_FIRST_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, level, rootRef, tools]);

  return level;
}
