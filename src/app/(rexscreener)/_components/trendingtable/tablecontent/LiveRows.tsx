"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
} from "react";
import { Conveyor } from "./liveConveyor";
import {
  applyMove,
  planMoves,
  priceMove,
  reconcileOrder,
  spreadMoves,
  takePlayable,
  type Move,
  type MoveDir,
} from "./liveMoves";
import { useLiveLevel, useLiveWave, useReducedMotion } from "./liveWave";

/**
 * The RexScreener's live rows (owner requests):
 *  - FLOW: the list keeps flowing from its top to its bottom, #1, #2, #3 … (liveConveyor.ts);
 *  - MOVES: at every price refresh a coin whose price went up moves above the coin over it, and a coin whose
 *    price went down moves below the coin under it (liveMoves.ts). One cent is enough (priceMove), also for
 *    the Price cell's green / red, so a move and its colour always agree. The moves of one refresh are
 *    spread over the time to the next one.
 *
 * Each row sits in an item: the item carries the flow, the row inside it the short slide of a move, so the
 * two never fight over one transform and both stay on the compositor. The order lives here, not in the
 * table: a move renders two rows, not the whole page.
 *
 * Everything holds still while the trader is on the list: pointer over the rows, a touch (4 s), a scroll
 * (1.2 s), an open popup, a hidden tab, `hold`. Keyboard focus in the rows also puts every row back in its
 * own place. Off with prefers-reduced-motion.
 */

/** How the moves of one price refresh (10 s, index.tsx PRICE_REFRESH_MS) are spread over it. */
const SPREAD_MS = 8_800;
const STEP_MIN_MS = 350;
const STEP_MAX_MS = 2200;
/** Look again this soon while the list is held. */
const HELD_MS = 250;
const TOUCH_HOLD_MS = 4000;
const SCROLL_HOLD_MS = 1200;
const POPUP_POLL_MS = 400;

const SLIDE: KeyframeAnimationOptions = {
  duration: 480,
  easing: "cubic-bezier(.22,.8,.25,1)",
};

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

const itemsOf = (track: HTMLElement) =>
  Array.from(track.children).filter((el) => el.classList.contains("rx-flow__item")) as HTMLElement[];
const rowOf = (item: HTMLElement) => item.querySelector<HTMLElement>(":scope > .rx-row");

type Props<T> = {
  /** The rows in list order (the list's own sort). */
  items: T[];
  keyOf: (item: T, index: number) => string;
  /** The live price. */
  priceOf: (item: T) => number | undefined;
  /** The price refresh counter (undefined: the prices don't refresh). */
  tick: number | undefined;
  /** The list flows from top to bottom (the plain list). */
  flow: boolean;
  /** Rows change places with their price (the list's default order). */
  moves: boolean;
  /** Page / sort / chain / search: start again from the top, in the list's own order. */
  resetKey: string;
  /** Hold still for now (a token loading, a page loading). */
  hold?: boolean;
  /** The list's vertical scroll area. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Other scrollers whose scrolling counts as the trader handling the list (the sideways ones). */
  extraScrollRefs?: RefObject<HTMLElement | null>[];
  /** One row (`.rx-row`) at its current place. */
  children: (item: T, index: number) => ReactNode;
};

export function LiveRows<T>({
  items,
  keyOf,
  priceOf,
  tick,
  flow,
  moves,
  resetKey,
  hold = false,
  scrollRef,
  extraScrollRefs,
  children,
}: Props<T>) {
  const winRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const level = useLiveLevel(winRef, !reduced);
  useLiveWave(trackRef, scrollRef, ".rx-row", !reduced && level === 0);

  const moving = moves && !reduced;

  /* ---------------- order ---------------- */
  const base = useMemo(() => items.map(keyOf), [items, keyOf]);
  const byKey = useMemo(() => new Map(items.map((t, i) => [base[i], t])), [items, base]);
  const [live, setLive] = useState<{ reset: string; keys: string[] } | null>(null);
  const heldRef = useRef(false);
  /** The rows as they are on screen, and every row's newest data (also of rows that left the list). */
  const shownRef = useRef<{ reset: string; keys: string[] }>({ reset: "", keys: [] });
  const memoryRef = useRef(new Map<string, T>());
  const order = useMemo(() => {
    const shown = shownRef.current;
    // The trader is on the list: a token joining or leaving it waits until they are done.
    if (heldRef.current && flow && shown.reset === resetKey && shown.keys.length) return shown.keys;
    return moving && live && live.reset === resetKey ? reconcileOrder(live.keys, base) : base;
    // the list is re-read at every refresh (`base`), so it catches up after the hold
  }, [moving, live, resetKey, base, flow]);

  /* The newest of everything for the timers and listeners below. */
  const orderRef = useRef(order);
  const ctxRef = useRef({ moving, resetKey, hold });
  useLayoutEffect(() => {
    orderRef.current = order;
    ctxRef.current = { moving, resetKey, hold };
    shownRef.current = { reset: resetKey, keys: order };
    const memory = new Map<string, T>();
    for (const k of order) {
      const item = byKey.get(k) ?? memoryRef.current.get(k);
      if (item !== undefined) memory.set(k, item);
    }
    memoryRef.current = memory;
  });

  /* ---------------- is the trader on the list? ---------------- */
  const focusedRef = useRef(false);
  /** Told when `held` or the keyboard focus changes (the flow). */
  const onHeldRef = useRef<(() => void) | null>(null);
  const judgeRef = useRef<() => void>(() => {});
  useEffect(() => {
    const win = winRef.current;
    const track = trackRef.current;
    if (!win || !track) return;
    let hovered = !!window.matchMedia?.("(hover: hover)").matches && win.matches(":hover");
    let touching = false;
    let touchMode = false;
    let popup = false;
    let until = 0;
    let timer = 0;
    const judge = () => {
      const now = performance.now();
      const next =
        hovered ||
        touching ||
        popup ||
        focusedRef.current ||
        ctxRef.current.hold ||
        document.hidden ||
        now < until;
      if (now < until) {
        window.clearTimeout(timer);
        timer = window.setTimeout(judge, until - now + 10);
      }
      if (next === heldRef.current) return;
      heldRef.current = next;
      onHeldRef.current?.();
    };
    judgeRef.current = judge;
    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      hovered = true;
      judge();
    };
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      hovered = false;
      judge();
    };
    const onDown = (e: PointerEvent) => {
      touchMode = e.pointerType === "touch";
      if (!touchMode) return;
      touching = true;
      judge();
    };
    const onUp = () => {
      if (!touching) return;
      touching = false;
      until = performance.now() + TOUCH_HOLD_MS;
      judge();
    };
    const onScroll = () => {
      until = Math.max(until, performance.now() + (touchMode ? TOUCH_HOLD_MS : SCROLL_HOLD_MS));
      judge();
    };
    const onFocusIn = (e: FocusEvent) => {
      // Mouse clicks focus buttons too; only keyboard focus stops the list.
      let keyboard = false;
      try {
        keyboard = !!(e.target as HTMLElement | null)?.matches(":focus-visible");
      } catch {
        keyboard = false;
      }
      if (!keyboard || focusedRef.current) return;
      focusedRef.current = true;
      judge();
      onHeldRef.current?.();
    };
    const onFocusOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (!focusedRef.current || (to && win.contains(to))) return;
      focusedRef.current = false;
      judge();
      onHeldRef.current?.();
    };
    const scroller = scrollRef.current;
    const touchRoot = scroller ?? win;
    const ups = ["pointerup", "pointercancel", "touchend", "touchcancel"] as const;
    win.addEventListener("pointerenter", onEnter);
    win.addEventListener("pointerleave", onLeave);
    win.addEventListener("focusin", onFocusIn);
    win.addEventListener("focusout", onFocusOut);
    touchRoot.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    for (const t of ups) window.addEventListener(t, onUp, { passive: true });
    const scrollers = [scroller, ...(extraScrollRefs ?? []).map((r) => r.current)].filter(
      (el): el is HTMLElement => !!el,
    );
    for (const el of scrollers) el.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", judge);
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      const open = popupOpen();
      if (open === popup) return;
      popup = open;
      judge();
    }, POPUP_POLL_MS);
    judge();
    return () => {
      judgeRef.current = () => {};
      window.clearInterval(poll);
      window.clearTimeout(timer);
      win.removeEventListener("pointerenter", onEnter);
      win.removeEventListener("pointerleave", onLeave);
      win.removeEventListener("focusin", onFocusIn);
      win.removeEventListener("focusout", onFocusOut);
      touchRoot.removeEventListener("pointerdown", onDown, { capture: true });
      for (const t of ups) window.removeEventListener(t, onUp);
      for (const el of scrollers) el.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", judge);
    };
    // the scrollers are the same elements for the table's whole life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef]);
  useEffect(() => judgeRef.current(), [hold]);

  /* ---------------- flow ---------------- */
  const [overflows, setOverflows] = useState(false);
  const conveyorRef = useRef<Conveyor | null>(null);
  const flowing = flow && !reduced && level < 2 && overflows;

  // Off while every row fits in the view: nothing to flow. (An effect, not a layout effect: coming back to
  // the page the rows mount together with the scroll area around them, and a child's layout effects run
  // before its parents' refs are set. The flow stayed off after visiting another page.)
  useEffect(() => {
    const scroller = scrollRef.current;
    const track = trackRef.current;
    if (!scroller || !track || typeof ResizeObserver === "undefined") return;
    const check = () => {
      // the sticky column header takes ~40px of the view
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
    const c = new Conveyor(win, track);
    conveyorRef.current = c;
    const apply = () => {
      if (focusedRef.current) {
        c.drop();
      } else if (!c.on) {
        c.build(0);
      }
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
  }, [flowing]);

  // New page / order: start from the top.
  useLayoutEffect(() => {
    const c = conveyorRef.current;
    if (!c?.on) return;
    c.build(0);
    if (!heldRef.current) c.play();
  }, [resetKey]);

  /* ---------------- moves: planned at each price refresh, played one step after the other ---------------- */
  const stepsRef = useRef<Move[]>([]);
  const timerRef = useRef(0);
  /** Who moved in the step being rendered (glow + arrow). */
  const moversRef = useRef(new Map<string, MoveDir>());
  const pricesRef = useRef(new Map<string, number>());
  const tickRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  useEffect(() => {
    // New page / order, or the moves went off: drop what was planned.
    stepsRef.current = [];
    window.clearTimeout(timerRef.current);
  }, [resetKey, moving]);

  const makeMove = useCallback((move: Move) => {
    const keys = applyMove(orderRef.current, move);
    if (keys === orderRef.current) return;
    moversRef.current.set(move.key, move.dir);
    orderRef.current = keys;
    setLive({ reset: ctxRef.current.resetKey, keys });
  }, []);

  useEffect(() => {
    if (tick === undefined || tick === tickRef.current) return;
    tickRef.current = tick;
    const dirs = new Map<string, MoveDir>();
    const prices = new Map<string, number>();
    items.forEach((t, i) => {
      const value = priceOf(t);
      if (value == null || !Number.isFinite(value)) return;
      const key = base[i];
      const before = pricesRef.current.get(key);
      const dir = before === undefined ? 0 : priceMove(before, value);
      if (dir) dirs.set(key, dir);
      // less than a cent: measured from the same price next time, so slow moves add up
      prices.set(key, dir || before === undefined ? value : before);
    });
    pricesRef.current = prices;
    if (!moving) return;

    // what is left of the last refresh's moves (the list was held) is dropped: those rows have new
    // prices now, and a move must go with the colour of its price
    const track = trackRef.current;
    const els = track ? itemsOf(track) : [];
    const seen = new Set<string>();
    order.forEach((k, i) => {
      const row = els[i] ? rowOf(els[i]) : null;
      if (row?.dataset.vis != null) seen.add(k);
    });
    stepsRef.current = spreadMoves(planMoves(orderRef.current, dirs), (k) => seen.has(k));

    window.clearTimeout(timerRef.current);
    if (!stepsRef.current.length) return;
    const gap = Math.max(STEP_MIN_MS, Math.min(STEP_MAX_MS, SPREAD_MS / stepsRef.current.length));
    const play = () => {
      if (!ctxRef.current.moving || !stepsRef.current.length) return;
      if (heldRef.current) {
        timerRef.current = window.setTimeout(play, HELD_MS);
        return;
      }
      const move = takePlayable(stepsRef.current, orderRef.current, dirs);
      if (move) makeMove(move);
      timerRef.current = window.setTimeout(play, gap);
    };
    timerRef.current = window.setTimeout(play, 300);
    // `order` only tells which rows are in view at this refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, items, base, priceOf, moving, makeMove]);

  /* ---------------- slide the rows that changed places ---------------- */
  const topsRef = useRef<{ reset: string; tops: Map<string, number> }>({ reset: "", tops: new Map() });
  const slidesRef = useRef(new Map<HTMLElement, Animation>());
  const orderSig = order.join("|");
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const movers = moversRef.current;
    moversRef.current = new Map();
    const c = conveyorRef.current;
    const offset = c?.on ? c.offset() : 0;
    const before = topsRef.current;
    const tops = new Map<string, number>();
    // reads first, then writes: one layout
    const todo: { item: HTMLElement; row: HTMLElement; from: number; dir?: MoveDir }[] = [];
    itemsOf(track).forEach((item, i) => {
      const key = order[i];
      if (key === undefined) return;
      const top = item.offsetTop;
      tops.set(key, top);
      const was = before.tops.get(key);
      const row = rowOf(item);
      if (was === undefined || was === top || !row) return;
      // what the eye sees: both places on the flowing list
      let from = c?.on ? c.place(was, offset) - c.place(top, offset) : was - top;
      if (c?.on && Math.abs(from) > c.wrapGap) from = 0; // one of them is wrapping round: no slide
      const running = slidesRef.current.get(row);
      if (from && running?.playState === "running") {
        from += new DOMMatrixReadOnly(getComputedStyle(row).transform).m42;
      }
      todo.push({ item, row, from, dir: movers.get(key) });
    });
    topsRef.current = { reset: resetKey, tops };
    c?.sync();
    if (before.reset !== resetKey || reduced || !flow) return;

    for (const { item, row, from, dir } of todo) {
      if (typeof row.animate !== "function") continue;
      if (dir) {
        row.dataset.dir = dir === 1 ? "up" : "down";
        row.animate([{ opacity: 1 }, { opacity: 0.9, offset: 0.35 }, { opacity: 0 }], {
          duration: 1700,
          easing: "ease-out",
          pseudoElement: "::after",
        });
        // (phones have no rank column: animating something that isn't shown would cost frames)
        const arrow = row.querySelector<HTMLElement>(".rx-mv");
        if (arrow?.getClientRects().length) {
          arrow.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], {
            duration: 4200,
          });
        }
      }
      if (level === 2 || !from) continue;
      slidesRef.current.get(row)?.cancel();
      const an = row.animate(
        [{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }],
        SLIDE,
      );
      slidesRef.current.set(row, an);
      if (dir) item.dataset.moving = "";
      an.onfinish = an.oncancel = () => {
        if (slidesRef.current.get(row) !== an) return;
        slidesRef.current.delete(row);
        delete item.dataset.moving;
      };
    }
    // orderSig stands for `order`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderSig, resetKey]);

  // Row heights change with the width: remember the new places without sliding there.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const els = itemsOf(track);
      orderRef.current.forEach((k, i) => {
        if (els[i]) topsRef.current.tops.set(k, els[i].offsetTop);
      });
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={winRef} className="rx-flow w-full" data-flow="off" data-level={level}>
      <div ref={trackRef} className="rx-flow__track">
        {order.map((k, i) => {
          const item = byKey.get(k) ?? memoryRef.current.get(k);
          return item === undefined ? null : (
            <div key={k} className="rx-flow__item">
              {children(item, i)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Golden / Pump Reports cards: the same live figures and shine, the cards keep their places. */
export function LiveCards({
  scrollRef,
  children,
  ...ul
}: { scrollRef: RefObject<HTMLElement | null> } & ComponentPropsWithoutRef<"ul">) {
  const ref = useRef<HTMLUListElement>(null);
  const reduced = useReducedMotion();
  const level = useLiveLevel(ref, !reduced);
  useLiveWave(ref, scrollRef, ".rx-rp-item", !reduced && level === 0);
  return (
    <ul ref={ref} {...ul}>
      {children}
    </ul>
  );
}
