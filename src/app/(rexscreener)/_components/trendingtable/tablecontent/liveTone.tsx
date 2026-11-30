"use client";

import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import clsx from "clsx";
import type { MoveDir } from "./liveMoves";

/**
 * Live number colours for the RexScreener list and the Golden / Pump Reports (owner request): at every refresh of a figure's source
 * the shown number is compared with the one at the previous refresh — up: green, down: red (a short
 * flash, then the colour holds until the next refresh; Mcap / Price, refreshed every few seconds, hold it for
 * TONE_HOLD_MS), unchanged (and first load): dark gold, with the list's shine wave passing over it.
 * Styles: styles/pages/screener-live.css.
 */

/** How long Mcap / Price stay green or red when nothing changes after it. */
export const TONE_HOLD_MS = 9_000;

export type LiveTone = "up" | "down" | "flat";

/** The list's refresh counters: `list` = /api/trending, `market` = the prices (a time, ms). */
export type LiveTicks = { list: number; market: number | undefined };

type RowTick = LiveTicks & {
  step: number | undefined;
  overlayAt: number;
  price: number | undefined;
  mcap: number | undefined;
  changedAt: number;
  ticks: LiveTicks;
};

/**
 * Each row's own refresh counters: its `market` only moves on when its price or market cap changed, when its
 * green / red runs out, or when the pair's other figures were refreshed (`overlayAt`). The prices refresh
 * every few seconds, and the rows nothing happened to need not render for it.
 */
export function useRowTicks<T extends { usdPrice?: number; marketCap?: number }>(
  rows: T[],
  keyOf: (row: T, i: number) => string,
  ticks: LiveTicks,
  overlayAt: number,
  enabled: boolean,
): Map<string, LiveTicks> | null {
  const memory = useRef(new Map<string, RowTick>());
  return useMemo(() => {
    if (!enabled) return null;
    const step = ticks.market;
    const next = new Map<string, RowTick>();
    const out = new Map<string, LiveTicks>();
    rows.forEach((row, i) => {
      const key = keyOf(row, i);
      const was = memory.current.get(key);
      let changedAt = was?.changedAt ?? 0;
      let market = was ? was.market : step;
      if (was && step !== undefined && step !== was.step) {
        const changed = row.usdPrice !== was.price || row.marketCap !== was.mcap;
        const ranOut = changedAt > 0 && step - changedAt >= TONE_HOLD_MS;
        if (changed) changedAt = step;
        else if (ranOut) changedAt = 0;
        if (changed || ranOut || market === undefined || overlayAt !== was.overlayAt) market = step;
      }
      const same = was && was.market === market && was.list === ticks.list;
      const moved = !was || step !== was.step;
      next.set(key, {
        list: ticks.list,
        market,
        step,
        overlayAt: moved ? overlayAt : was.overlayAt,
        price: moved ? row.usdPrice : was.price,
        mcap: moved ? row.marketCap : was.mcap,
        changedAt,
        ticks: same ? was.ticks : { list: ticks.list, market },
      });
      out.set(key, next.get(key)!.ticks);
    });
    memory.current = next;
    return out;
  }, [rows, keyOf, ticks, overlayAt, enabled]);
}

type ToneState = {
  tick: number | undefined;
  reset: string;
  value: number | undefined;
  text: string;
  tone: LiveTone;
  /** Changes so far: restarts the flash. */
  n: number;
  /** Tick of the last change. */
  since: number;
};

/**
 * Tone of one figure. `tick` = its source's refresh counter (undefined: not live); `reset` = anything
 * that changes the figure without the market moving (e.g. the timeframe), so it starts over unchanged.
 * Compares the displayed text first, so a move too small to show stays "unchanged"; with `moveOf` (the
 * price) that rule decides instead. `holdMs`: green / red stays this long when nothing changes after it (the
 * tick is a time then).
 *
 * Kept in a ref on purpose (not state): a state update while rendering made every row render twice per
 * refresh. The result only depends on the tick, so rendering again at the same tick gives the same tone.
 */
export function useLiveTone(
  value: number | undefined,
  text: string,
  tick: number | undefined,
  reset = "",
  moveOf?: (before: number, now: number) => MoveDir | 0,
  holdMs = 0,
): { tone: LiveTone; n: number } {
  const ref = useRef<ToneState | null>(null);
  const s = ref.current;
  if (!s) {
    ref.current = { tick, reset, value, text, tone: "flat", n: 0, since: 0 };
    return ref.current;
  }
  if (tick !== undefined && (s.tick !== tick || s.reset !== reset)) {
    let tone: LiveTone = "flat";
    if (
      s.tick !== undefined &&
      s.reset === reset &&
      (moveOf || text !== s.text) &&
      value != null &&
      s.value != null &&
      Number.isFinite(value) &&
      Number.isFinite(s.value)
    ) {
      const dir = moveOf ? moveOf(s.value, value) : Math.sign(value - s.value);
      tone = dir > 0 ? "up" : dir < 0 ? "down" : "flat";
    }
    const changed = tone !== "flat";
    const held = !changed && s.reset === reset && s.tone !== "flat" && tick - s.since < holdMs;
    ref.current = {
      tick,
      reset,
      // `moveOf`: too small to count is measured from the same price next time, so slow moves add up
      value: moveOf && !changed && s.reset === reset && s.value != null ? s.value : value,
      text,
      tone: held ? s.tone : tone,
      n: changed ? s.n + 1 : s.n,
      since: changed ? tick : s.since,
    };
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
