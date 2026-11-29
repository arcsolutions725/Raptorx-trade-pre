"use client";

import { useEffect, useState } from "react";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import { trendSparklineCacheKey } from "@/hooks/useTrendingSparklines";
import { pct24h } from "./tokenMeta";

/**
 * Live 24h sparklines for the RexScreener rows.
 *
 * History (24 hourly slots, oldest first), in units relative to the price when the row first loaded
 * (last slot = 1), from real figures only:
 *  - Birdeye's 24h price history (/api/trending/sparklines, min–max normalised on the server), put
 *    back on a price scale with the row's own 24h / 6h / 1h changes, when that calibration holds;
 *  - otherwise the DexScreener pair's checkpoints: price 24h, 6h, 1h and 5m ago (from its % changes)
 *    and now, joined by straight lines.
 * Then every market refresh (/api/trending/market, ~20 s) appends the row's new price at the right and
 * the oldest slot drops off the left, so the line keeps moving while the list is open.
 */

export const SPARK_SLOTS = 24;

export type LiveSpark = {
  /** History + live ticks, oldest first, at most SPARK_SLOTS long (relative units). */
  points: number[];
  /** Number of live ticks appended so far (drives the shift animation). */
  v: number;
};

type Entry = LiveSpark & {
  base: number[];
  ticks: number[];
  /** Price the relative units are measured against (null until a price is known). */
  ref: number | null;
  /** Market refresh the last tick came from. */
  tick: number | null;
  birdeye: boolean;
};

const fin = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** Price `pct`% ago relative to now (= 1). */
function before(pct: number | undefined): number | null {
  if (pct == null || pct <= -100) return null;
  const p = 1 / (1 + pct / 100);
  return Number.isFinite(p) && p > 0 ? p : null;
}

/** Linear resample of an evenly spaced series to `n` points. */
function resample(values: number[], n: number): number[] {
  if (values.length === n) return values;
  const out: number[] = [];
  const last = values.length - 1;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * last;
    const j = Math.min(last - 1, Math.floor(x));
    const f = x - j;
    out.push(values[j] + (values[j + 1] - values[j]) * f);
  }
  return out;
}

/** [hours ago, relative price] checkpoints, oldest first; the last one is now (1). */
function checkpoints(t: TrendingToken): [number, number][] {
  const w = t.dexWindows?.priceChange;
  const out: [number, number][] = [];
  const add = (h: number, pct: number | undefined) => {
    const p = before(pct);
    if (p != null) out.push([h, p]);
  };
  // The pair's own 24h figure first (same pair as the live price), else the list's.
  add(24, fin(w?.["24h"]) ?? pct24h(t.pricePercentChange));
  add(6, fin(w?.["6h"]));
  add(1, fin(w?.["1h"]));
  add(5 / 60, fin(w?.["5m"]));
  out.push([0, 1]);
  return out;
}

/** Birdeye's normalised 24h series on the relative price scale, or null when it can't be anchored. */
function fromBirdeye(y: number[], t: TrendingToken, cps: [number, number][]): number[] | null {
  const n = y.length;
  if (n < 8 || y.some((v) => !Number.isFinite(v))) return null;
  const yNow = y[n - 1];
  const at = (h: number) => {
    const x = (1 - h / 24) * (n - 1);
    const j = Math.max(0, Math.min(n - 2, Math.floor(x)));
    return y[j] + (y[j + 1] - y[j]) * (x - j);
  };
  // Birdeye's own 24h change for its own series; the pair's 6h / 1h as other anchors.
  const anchors = cps.slice(0, -1).map(([h, p]) =>
    h === 24 ? ([h, before(pct24h(t.pricePercentChange)) ?? p] as const) : ([h, p] as const),
  );
  let best: { dy: number; dp: number } | null = null;
  for (const [h, p] of anchors) {
    if (h < 1) continue;
    const dy = yNow - at(h);
    const dp = 1 - p;
    if (Math.abs(dy) < 0.15 || dp === 0 || Math.sign(dy) !== Math.sign(dp)) continue;
    if (!best || Math.abs(dy) > Math.abs(best.dy)) best = { dy, dp };
  }
  if (!best) return null;
  const k = best.dp / best.dy;
  const prices = y.map((v) => 1 + (v - yNow) * k);
  if (prices.some((p) => !(p > 0))) return null;
  return resample(prices, SPARK_SLOTS);
}

/** The row's last 24 h as SPARK_SLOTS hourly points (relative, last = 1), or null without data. */
export function buildSparkHistory(t: TrendingToken, birdeyeY?: number[]): number[] | null {
  const cps = checkpoints(t);
  if (birdeyeY && birdeyeY.length >= 8) {
    const b = fromBirdeye(birdeyeY, t, cps);
    if (b) return b;
  }
  if (cps.length < 2 || cps[0][0] !== 24) return null;
  const out: number[] = [];
  for (let i = 0; i < SPARK_SLOTS; i++) {
    const h = 24 * (1 - i / (SPARK_SLOTS - 1));
    let j = 0;
    while (j < cps.length - 2 && cps[j + 1][0] > h) j++;
    const [h0, p0] = cps[j];
    const [h1, p1] = cps[j + 1];
    const f = h0 === h1 ? 1 : (h0 - h) / (h0 - h1);
    out.push(p0 + (p1 - p0) * Math.max(0, Math.min(1, f)));
  }
  return out;
}

const price = (t: TrendingToken): number | null => {
  const p = fin(t.usdPrice);
  return p != null && p > 0 ? p : null;
};

/**
 * Per row (trendSparklineCacheKey): the frozen 24h history plus the prices of every market refresh
 * since. `ready` = the inputs the history needs are in (market overlay, Birdeye request settled), so
 * a row's history is built once. `marketTick` = the market overlay's dataUpdatedAt (null: no live
 * ticks, e.g. the Golden / Pump views, which don't refresh).
 */
export function useLiveSparkSeries(
  rows: TrendingToken[],
  birdeye: Record<string, number[]>,
  ready: boolean,
  marketTick: number | null,
): Map<string, LiveSpark> {
  const [map, setMap] = useState<Map<string, Entry>>(() => new Map());

  useEffect(() => {
    setMap((prev) => {
      let changed = false;
      const next = new Map<string, Entry>();
      for (const t of rows) {
        const key = trendSparklineCacheKey(t);
        if (!key || next.has(key)) continue;
        const now = price(t);
        const by = birdeye[key];
        let e = prev.get(key);
        if (!e) {
          if (!ready) continue;
          const base = buildSparkHistory(t, by);
          if (!base) continue;
          e = { base, ticks: [], ref: now, tick: marketTick, birdeye: !!by, v: 0, points: base };
          changed = true;
        } else {
          if (!e.birdeye && by) {
            // Birdeye's history arrived after the row was built: use its shape for the history part.
            const base = buildSparkHistory(t, by);
            if (base && base !== e.base) {
              e = { ...e, base, birdeye: true };
              e.points = [...e.base, ...e.ticks].slice(-SPARK_SLOTS);
              changed = true;
            }
          }
          if (marketTick != null && e.tick !== marketTick && now != null) {
            const ref = e.ref ?? now;
            const ticks = [...e.ticks, now / ref].slice(-SPARK_SLOTS);
            e = {
              ...e,
              ref,
              ticks,
              tick: marketTick,
              v: e.v + 1,
              points: [...e.base, ...ticks].slice(-SPARK_SLOTS),
            };
            changed = true;
          }
        }
        next.set(key, e);
      }
      if (next.size !== prev.size) changed = true;
      return changed ? next : prev;
    });
  }, [rows, birdeye, ready, marketTick]);

  return map;
}
