"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { LiveText, type LiveTone } from "./liveTone";

type Tone = "up" | "down" | "flat" | "none";

function toneOf(changePct: number | undefined): Tone {
  if (changePct == null || !Number.isFinite(changePct)) return "none";
  if (Math.abs(changePct) < 0.005) return "flat";
  return changePct > 0 ? "up" : "down";
}

function format24hLabel(changePct: number | undefined): {
  text: string;
  title: string;
  tone: Tone;
} {
  const tone = toneOf(changePct);
  if (changePct == null || tone === "none") {
    return { text: "—", title: "", tone };
  }
  const rawAbs = Math.abs(changePct);
  const fullTitle = `${changePct > 0 ? "▲ " : "▼ "}${rawAbs.toLocaleString(undefined, {
    maximumFractionDigits: 6,
  })}%`;

  if (tone === "flat") {
    return { text: "0.00%", title: "0.00%", tone };
  }

  const sign = changePct > 0 ? "▲ " : "▼ ";
  let display: string;
  if (rawAbs < 1000) {
    display = `${sign}${rawAbs.toFixed(2)}%`;
  } else if (rawAbs < 1_000_000) {
    const k = rawAbs / 1000;
    display = `${sign}${k >= 100 ? k.toFixed(1) : k.toFixed(2)}K%`;
  } else if (rawAbs < 1_000_000_000) {
    const m = rawAbs / 1_000_000;
    display = `${sign}${m >= 100 ? m.toFixed(1) : m.toFixed(2)}M%`;
  } else if (rawAbs < 1_000_000_000_000) {
    const b = rawAbs / 1_000_000_000;
    display = `${sign}${b >= 100 ? b.toFixed(1) : b.toFixed(2)}B%`;
  } else {
    const t = rawAbs / 1_000_000_000_000;
    display = `${sign}${t >= 100 ? t.toFixed(1) : t.toFixed(2)}T%`;
  }

  return { text: display, title: fullTitle, tone };
}

/** The change badge's text ("▲ 3.32%"), for comparing refreshes. */
export function change24hText(changePct: number | undefined): string {
  return format24hLabel(changePct).text;
}

/**
 * Price change as a badge (RexScreener change column), coloured by its sign: ▲ green, ▼ red, 0.00% dark
 * gold with the shine (owner: the figure itself says up or down, so unlike Mcap / Price / Volume /
 * Liquidity it doesn't follow the refresh). With `live` it still flashes when the figure changes.
 */
export function Token24hChangeBadge({
  changePct24h,
  live,
}: {
  changePct24h: number | undefined;
  /** `n` = changes so far (restarts the flash). */
  live?: { n: number; col: number };
}) {
  const label = format24hLabel(changePct24h);
  if (label.tone === "none") {
    return <span className="text-rx-text-3">—</span>;
  }
  const badgeTone: LiveTone = label.tone;
  return (
    <span
      title={label.title || undefined}
      className={clsx(
        "rx-badge max-w-full overflow-hidden text-ellipsis tabular-nums",
        badgeTone === "up"
          ? "rx-badge--up"
          : badgeTone === "down"
            ? "rx-badge--down"
            : live
              ? "rx-badge--gold rx-live-badge"
              : "rx-badge--neutral",
      )}
    >
      {live ? (
        <LiveText
          tone={badgeTone}
          n={live.n}
          col={live.col}
          className="rx-live--badge"
        >
          {label.text}
        </LiveText>
      ) : (
        label.text
      )}
    </span>
  );
}

/* ---------------------------------- trend line ---------------------------------- */

type LineTone = "up" | "down" | "flat";

/** Line colours: RaptorX up / down, dark gold when the line hasn't moved. */
const LINE: Record<LineTone, string> = {
  up: "#45E3A3",
  down: "#FF7A7A",
  flat: "#C9A04E",
};

/** Moves smaller than this (fraction of the price) read as "unchanged". */
const FLAT_REL = 0.0005;
/** Spans smaller than this (fraction of the price) are drawn at this height, so tiny wiggles look flat. */
const MIN_SPAN_REL = 0.003;

const PAD_X = 1.5;
/** Live lines leave room for the head dot at the right end. */
const PAD_R_LIVE = 4;
const PAD_Y = 3.5;

function lineShape(points: number[] | undefined, w: number, h: number, padR: number) {
  if (!points || points.length < 2 || points.some((p) => !Number.isFinite(p))) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const rel = first > 0 ? last / first - 1 : 0;
  const tone: LineTone = Math.abs(rel) < FLAT_REL ? "flat" : rel > 0 ? "up" : "down";
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of points) {
    if (p < min) min = p;
    if (p > max) max = p;
    sum += p;
  }
  const mean = sum / points.length;
  const span = Math.max(max - min, Math.abs(mean) * MIN_SPAN_REL, 1e-12);
  const mid = (max + min) / 2;
  const step = (w - PAD_X - padR) / (points.length - 1);
  const xy = points.map((p, i) => {
    const yn = 0.5 + (p - mid) / span;
    return [PAD_X + i * step, PAD_Y + (1 - yn) * (h - 2 * PAD_Y)] as const;
  });
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const [lx, ly] = xy[xy.length - 1];
  return { d, tone, step, lx, ly, rel };
}

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

type Props = {
  /** The line, oldest first (any unit; liveSeries.ts). Missing: a dash. */
  points: number[] | undefined;
  /** Live ticks appended so far: each new one slides the line left by one step. */
  version?: number;
  /** History still loading: a skeleton instead of the dash. */
  isFetching?: boolean;
  /** `area`: full-width line with a soft fill under it (Golden / Pump report cards). */
  variant?: "row" | "area";
  /** The list (refreshing): head dot, and the line redrawn left to right by the list's wave. */
  live?: boolean;
};

/**
 * Trend line (owner request: drawn live, left to right): in the list the line is redrawn from the left
 * each time the shine wave reaches its row, and with each market refresh the new price arrives at the
 * right while the line slides left. Green going up, red going down, dark gold when unchanged. Only
 * transforms move (screener-live.css), so nothing repaints.
 */
export function Token24hSparkline({
  points,
  version = 0,
  isFetching,
  variant = "row",
  live = false,
}: Props) {
  const area = variant === "area";
  const wrapRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [areaW, setAreaW] = useState(320);

  // Cards: draw at the real width (no stretched strokes, exact running light).
  useLayoutEffect(() => {
    if (!area) return;
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const cw = Math.round(entries[0]?.contentRect.width ?? 0);
      if (cw > 40) setAreaW(cw);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [area]);

  const w = area ? areaW : 80;
  const h = area ? 56 : 28;
  const padR = live ? PAD_R_LIVE : PAD_X;
  const shape = useMemo(() => lineShape(points, w, h, padR), [points, w, h, padR]);
  const has = shape != null;

  // A new live point: start one step to the right and slide into place (a composited transform; the
  // cell clips it). Only for rows in view.
  const shownVersion = useRef(version);
  useLayoutEffect(() => {
    if (version === shownVersion.current) return;
    shownVersion.current = version;
    const el = plotRef.current;
    if (!el || !shape || reducedMotion() || typeof el.animate !== "function") return;
    if (live && !el.closest("[data-vis]")) return;
    el.animate(
      [{ transform: `translateX(${shape.step.toFixed(2)}px)` }, { transform: "translateX(0)" }],
      { duration: 1100, easing: "cubic-bezier(.22,.7,.2,1)" },
    );
  }, [version, shape, live]);

  const fillId = `rx-spark-${useId().replace(/:/g, "")}`;
  const color = shape ? LINE[shape.tone] : "";
  const line = shape ? (
    <path
      d={shape.d}
      fill="none"
      stroke={color}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ) : null;

  return (
    <div
      ref={wrapRef}
      className={clsx(
        "rx-spark relative shrink-0 overflow-hidden",
        area ? "h-14 w-full" : "h-7 w-20",
        live && "is-live",
      )}
      data-tone={shape?.tone ?? "none"}
    >
      {!has ? (
        isFetching ? (
          <span className="rx-skel absolute inset-x-2 top-1/2 h-1 -translate-y-1/2" aria-hidden="true" />
        ) : (
          <span className="flex h-full items-center justify-end text-rx-text-3" aria-hidden="true">
            —
          </span>
        )
      ) : (
        <div ref={plotRef} className="relative h-full w-full">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            width={w}
            height={h}
            className={clsx("block h-full w-full", live ? "rx-spark__ghost" : "rx-spark__svg--draw")}
            preserveAspectRatio="none"
            aria-hidden
          >
            {area ? (
              <>
                <defs>
                  <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={color} stopOpacity="0.28" />
                    <stop offset="1" stopColor={color} stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d={`${shape.d}L${(w - padR).toFixed(1)} ${h}L${PAD_X} ${h}Z`}
                  fill={`url(#${fillId})`}
                />
              </>
            ) : null}
            {line}
          </svg>
          {live ? (
            <div className="rx-spark__win">
              <div className="rx-spark__in h-full w-full">
                <svg
                  viewBox={`0 0 ${w} ${h}`}
                  width={w}
                  height={h}
                  className="block h-full w-full"
                  preserveAspectRatio="none"
                  aria-hidden
                >
                  {area ? (
                    <path
                      d={`${shape.d}L${(w - padR).toFixed(1)} ${h}L${PAD_X} ${h}Z`}
                      fill={`url(#${fillId})`}
                    />
                  ) : null}
                  {line}
                  <circle cx={shape.lx} cy={shape.ly} r={area ? 2.6 : 2} fill={color} />
                </svg>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
