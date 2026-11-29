"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";

/**
 * Live number colours for the RexScreener list (owner request): at every refresh of a figure's source
 * the shown number is compared with the one at the previous refresh — up: green, down: red (a short
 * flash, then the colour holds until the next refresh), unchanged (and first load): dark gold with a
 * soft shine passing over it. Styles: styles/pages/screener-live.css.
 */

export type LiveTone = "up" | "down" | "flat";

/** The list's refresh counters: `list` = /api/trending, `market` = the Dex market overlay. */
export type LiveTicks = { list: number; market: number };

type ToneState = {
  tick: number;
  reset: string;
  value: number | undefined;
  text: string;
  tone: LiveTone;
  /** Changes so far: restarts the flash. */
  n: number;
};

/**
 * Tone of one figure. `tick` = its source's refresh counter (undefined: not live); `reset` = anything
 * that changes the figure without the market moving (e.g. the timeframe), so it starts over unchanged.
 * Compares the displayed text first, so a move too small to show stays "unchanged".
 */
export function useLiveTone(
  value: number | undefined,
  text: string,
  tick: number | undefined,
  reset = "",
): { tone: LiveTone; n: number } {
  const [s, setS] = useState<ToneState>(() => ({
    tick: tick ?? 0,
    reset,
    value,
    text,
    tone: "flat",
    n: 0,
  }));
  if (tick !== undefined && (s.tick !== tick || s.reset !== reset)) {
    let tone: LiveTone = "flat";
    if (
      s.reset === reset &&
      text !== s.text &&
      value != null &&
      s.value != null &&
      Number.isFinite(value) &&
      Number.isFinite(s.value)
    ) {
      tone = value > s.value ? "up" : value < s.value ? "down" : "flat";
    }
    const next: ToneState = {
      tick,
      reset,
      value,
      text,
      tone,
      n: tone === "flat" ? s.n : s.n + 1,
    };
    // Adjusting state while rendering (React's "store information from previous renders" pattern).
    setS(next);
    return { tone: next.tone, n: next.n };
  }
  return { tone: s.tone, n: s.n };
}

/**
 * Line up an element's endless CSS animations on the document timeline, so copies of a row (the
 * list's flowing loop) and rows mounted at different times shine in step.
 */
export function syncEndlessAnimations(el: Element | null) {
  if (!el || typeof (el as HTMLElement).getAnimations !== "function") return;
  for (const a of (el as HTMLElement).getAnimations({ subtree: true })) {
    if (a.effect?.getTiming().iterations === Infinity) a.startTime = 0;
  }
}

/** Stable 0–1 phase per token, so each row shines at its own moment (and its copy at the same one). */
export function livePhase(seed: string | undefined): number {
  let h = 0;
  const s = seed ?? "";
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}

/** Shine period (screener-live.css `rx-live-shine`). */
const SHINE_S = 4.8;

/** The number itself: coloured by its tone; `col` staggers the shine across a row (left to right). */
export function LiveText({
  tone,
  n,
  phase,
  col,
  className,
  title,
  children,
}: {
  tone: LiveTone;
  n: number;
  phase: number;
  col: number;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    syncEndlessAnimations(ref.current);
  }, [tone, n]);
  return (
    <span
      ref={ref}
      // a new change restarts the flash
      key={tone === "flat" ? "flat" : `${tone}-${n}`}
      className={clsx("rx-live", `is-${tone}`, tone !== "flat" && n > 0 && "is-flash", className)}
      style={{ "--rx-live-delay": `${-(phase * SHINE_S + col * 0.22).toFixed(2)}s` } as CSSProperties}
      title={title}
    >
      {children}
    </span>
  );
}
