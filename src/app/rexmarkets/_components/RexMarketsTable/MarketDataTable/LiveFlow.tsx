"use client";

/**
 * Rex Predictions, like the RexScreener list (owner, 2026-12-02): the page keeps flowing from its top to its
 * bottom, first market, second, third … and the first again (cards: a row of cards at a time), and every odds
 * bar on screen fills from left to right, one market a little after the other.
 *
 * The same pieces as the RexScreener list: the flow is liveConveyor (one transform animation per item, on the
 * compositor), the bars are liveWave's window loops (LiveBar below), and it holds still under the mouse, a
 * finger, scrolling, a popup or keyboard focus (liveHold). Off with prefers-reduced-motion, and step by step
 * on a device that can't keep up (useLiveLevel). Styles: styles/pages/predictions-live.css.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import clsx from "clsx";
import { Conveyor } from "@/app/(rexscreener)/_components/trendingtable/tablecontent/liveConveyor";
import { useLiveHold } from "@/app/(rexscreener)/_components/trendingtable/tablecontent/liveHold";
import {
  useLiveLevel,
  useLiveWave,
  useReducedMotion,
} from "@/app/(rexscreener)/_components/trendingtable/tablecontent/liveWave";
import "@/styles/pages/predictions-live.css";

export function LiveFlow({
  as: Tag = "div",
  className,
  label,
  grid = false,
  resetKey,
  hold = false,
  scrollRef,
  children,
}: {
  as?: "div" | "ul";
  /** the track's own classes (the card grid) */
  className?: string;
  label?: string;
  /** Cards, several to a row. */
  grid?: boolean;
  /** Page / category / search / view: start again from the top. */
  resetKey: string;
  hold?: boolean;
  /** The page's vertical scroll area. */
  scrollRef: RefObject<HTMLElement | null>;
  /** The markets, each one `.rx-flow__item`. */
  children: ReactNode;
}) {
  const winRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLElement | null>(null);
  const reduced = useReducedMotion();
  const { heldRef, focusedRef, onHeldRef, manualRef } = useLiveHold({ winRef, scrollRef, hold });
  const level = useLiveLevel(winRef, !reduced);
  useLiveWave(trackRef, scrollRef, ".rx-flow__item", !reduced && level === 0);

  const [overflows, setOverflows] = useState(false);
  const conveyorRef = useRef<Conveyor | null>(null);
  const flowing = !reduced && level < 2 && overflows;

  useEffect(() => {
    const scroller = scrollRef.current;
    const track = trackRef.current;
    if (!scroller || !track || typeof ResizeObserver === "undefined") return;
    const check = () => {
      setOverflows(track.offsetHeight > scroller.clientHeight - 40);
      conveyorRef.current?.sync();
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(scroller);
    ro.observe(track);
    return () => ro.disconnect();
  }, [scrollRef]);

  useEffect(() => {
    const win = winRef.current;
    const track = trackRef.current;
    if (!flowing || !win || !track) return;
    // only the markets near the view are animated (125 animated cards crash iPhones)
    const c = new Conveyor(win, track, grid, () => scrollRef.current);
    conveyorRef.current = c;
    const apply = () => {
      if (focusedRef.current) c.drop();
      // scrolled by hand: the markets in order, the view where it was
      else if (manualRef.current) c.release(scrollRef.current);
      else if (!c.on) c.build(0);
      if (heldRef.current) c.pause();
      else c.play();
      win.dataset.flow = c.on && !heldRef.current ? "running" : "paused";
    };
    onHeldRef.current = apply;
    apply();
    return () => {
      onHeldRef.current = null;
      c.drop();
      conveyorRef.current = null;
      win.dataset.flow = "off";
    };
  }, [flowing, grid, heldRef, focusedRef, onHeldRef, manualRef, scrollRef]);

  // a new page or list: from the top
  useLayoutEffect(() => {
    const c = conveyorRef.current;
    if (!c?.on) return;
    c.build(0);
    if (!heldRef.current) c.play();
  }, [resetKey, heldRef]);

  // the markets were refreshed: items that changed get their new paths
  useLayoutEffect(() => {
    conveyorRef.current?.sync();
  });

  return (
    <div ref={winRef} className="rx-flow rx-pm-flow w-full" data-flow="off" data-level={level}>
      <Tag
        ref={trackRef as never}
        className={clsx("rx-flow__track", className)}
        aria-label={label}
      >
        {children}
      </Tag>
    </div>
  );
}

/**
 * An odds bar that fills from left to right with the rest of the page (liveWave's window loop); the bar itself
 * stays readable under it. `parts`: one width for a single bar, two (Yes / No) for the split bar.
 */
export function LiveBar({
  parts,
  split = false,
  className,
  label,
}: {
  parts: { pct: number; color?: string }[];
  split?: boolean;
  className?: string;
  label?: string;
}) {
  const spans = parts.map((p, i) => (
    <span key={i} style={{ width: `${p.pct}%`, ...(p.color ? { background: p.color } : {}) }} />
  ));
  return (
    <div
      className={clsx(split ? "rx-split" : "rx-bar", "rx-pm-odds", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <div className="rx-pm-odds__ghost">{spans}</div>
      <div className="rx-spark__win">
        <div className="rx-spark__in">{spans}</div>
      </div>
    </div>
  );
}
