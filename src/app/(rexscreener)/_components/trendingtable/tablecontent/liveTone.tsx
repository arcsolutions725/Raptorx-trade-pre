"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";

/**
 * Live number colours for the RexScreener list and the Golden / Pump Reports (owner request): at every refresh of a figure's source
 * the shown number is compared with the one at the previous refresh — up: green, down: red (a short
 * flash, then the colour holds until the next refresh), unchanged (and first load): dark gold, with
 * the list's shine wave passing over it. Styles: styles/pages/screener-live.css.
 */

export type LiveTone = "up" | "down" | "flat";

/** The list's refresh counters: `list` = /api/trending, `market` = the Dex market overlay. */
export type LiveTicks = { list: number; market: number | undefined };

type ToneState = {
  tick: number | undefined;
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
 *
 * Kept in a ref on purpose (not state): a state update while rendering made every row render twice per
 * refresh. The result only depends on the tick, so rendering again at the same tick gives the same tone.
 */
export function useLiveTone(
  value: number | undefined,
  text: string,
  tick: number | undefined,
  reset = "",
): { tone: LiveTone; n: number } {
  const ref = useRef<ToneState | null>(null);
  const s = ref.current;
  if (!s) {
    ref.current = { tick, reset, value, text, tone: "flat", n: 0 };
    return ref.current;
  }
  if (tick !== undefined && (s.tick !== tick || s.reset !== reset)) {
    let tone: LiveTone = "flat";
    if (
      s.tick !== undefined &&
      s.reset === reset &&
      text !== s.text &&
      value != null &&
      s.value != null &&
      Number.isFinite(value) &&
      Number.isFinite(s.value)
    ) {
      tone = value > s.value ? "up" : value < s.value ? "down" : "flat";
    }
    ref.current = { tick, reset, value, text, tone, n: tone === "flat" ? s.n : s.n + 1 };
    return ref.current;
  }
  return s;
}

/**
 * The number itself: coloured by its tone; `col` staggers the shine across a row (left to right). The
 * flash is one opacity animation, only on rows / cards in view (liveWave's data-vis).
 */
export function LiveText({
  tone,
  n,
  col,
  className,
  title,
  children,
}: {
  tone: LiveTone;
  n: number;
  col: number;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shownN = useRef(n);
  useLayoutEffect(() => {
    if (shownN.current === n) return;
    shownN.current = n;
    const el = ref.current;
    if (!el || tone === "flat" || typeof el.animate !== "function") return;
    if (!el.closest("[data-vis]")) return;
    el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 900, easing: "ease-out" });
  }, [n, tone]);
  return (
    <span
      ref={ref}
      className={clsx("rx-live", `is-${tone}`, className)}
      style={{ "--c": col } as CSSProperties}
      title={title}
    >
      {children}
    </span>
  );
}
