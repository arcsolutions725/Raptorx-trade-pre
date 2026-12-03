"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Is the trader on the live list (LiveRows, LiveCards, the prediction cards)? It holds still while the mouse is on
 * it, a finger is on it, it is being scrolled, a popup is open, the tab is hidden, keyboard focus is in it, or
 * `hold`. With only the mouse on it (`mouseOnlyRef`) rows may still change places, except the ones at the mouse.
 */

/** The list goes on this long after the finger is up and the scrolling has stopped. */
const AFTER_MS = 350;
const POPUP_POLL_MS = 400;
/**
 * Scrolled up or down by hand (wheel, finger, scrollbar, owner 2026-12-02: "we should be able to manually
 * scroll up and down"): the flow stops and the rows go back in order, so rows that already went by can be
 * scrolled back to. It flows again this long after the last scroll, once the mouse / finger is off the list.
 */
const MANUAL_MS = 4000;
/** With a finger (phones have no mouse to hold the list): shorter, a long hold reads as "stuck" (client, 2026-11-30). */
const MANUAL_TOUCH_MS = 2000;
/** A scroll this soon after a wheel / touch / press / key is the trader's (not the page resizing). */
const INPUT_MS = 1000;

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

export function useLiveHold({
  winRef,
  scrollRef,
  extraScrollRefs,
  hold,
}: {
  /** The list. */
  winRef: RefObject<HTMLElement | null>;
  /** Its vertical scroll area (none: the page itself). */
  scrollRef: RefObject<HTMLElement | null>;
  /** Other scrollers whose scrolling counts as the trader handling the list (the sideways ones). */
  extraScrollRefs?: RefObject<HTMLElement | null>[];
  hold: boolean;
}) {
  const heldRef = useRef(false);
  /** The speed check (useLiveLevel) holds the list for a moment to compare. */
  const suspendedRef = useRef(false);
  const judgeRef = useRef<() => void>(() => {});
  const focusedRef = useRef(false);
  /** Told when `held` or the keyboard focus changes (the flow). */
  const onHeldRef = useRef<(() => void) | null>(null);
  /** Only the mouse holds the list (the moves go on, the rows at the mouse stay). */
  const mouseOnlyRef = useRef(false);
  /** Scrolled by hand (MANUAL_MS): the flow shows the rows in order (Conveyor.release). */
  const manualRef = useRef(false);
  const holdRef = useRef(hold);
  useLayoutEffect(() => {
    holdRef.current = hold;
  });

  useEffect(() => {
    const win = winRef.current;
    if (!win) return;
    let hovered = !!window.matchMedia?.("(hover: hover)").matches && win.matches(":hover");
    let touching = false;
    let popup = false;
    let until = 0;
    let manualUntil = 0;
    let lastInput = -Infinity;
    let touchInput = false;
    let timer = 0;
    const judge = () => {
      const now = performance.now();
      const manual = now < manualUntil || (manualRef.current && (hovered || touching));
      const stop =
        touching || popup || focusedRef.current || holdRef.current || document.hidden || now < until || manual;
      const next = stop || hovered || suspendedRef.current;
      mouseOnlyRef.current = next && !stop;
      const wake = Math.max(until, manualUntil);
      if (now < wake) {
        window.clearTimeout(timer);
        timer = window.setTimeout(judge, wake - now + 10);
      }
      const manualChanged = manual !== manualRef.current;
      manualRef.current = manual;
      if (next === heldRef.current) {
        if (manualChanged) onHeldRef.current?.();
        return;
      }
      heldRef.current = next;
      onHeldRef.current?.();
    };
    /** The trader scrolls the list up or down by hand. */
    const byHand = () => {
      manualUntil = performance.now() + (touchInput ? MANUAL_TOUCH_MS : MANUAL_MS);
      judge();
    };
    const onInput = () => {
      lastInput = performance.now();
      touchInput = false;
    };
    const onTouchInput = () => {
      lastInput = performance.now();
      touchInput = true;
    };
    const onPointerInput = (e: PointerEvent) => {
      if (e.pointerType === "touch") onTouchInput();
      else onInput();
    };
    const onWheel = (e: WheelEvent) => {
      onInput();
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) byHand();
    };
    let touchX = 0;
    let touchY = 0;
    const onTouchStart = (e: TouchEvent) => {
      onTouchInput();
      touchX = e.touches[0]?.clientX ?? 0;
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      onTouchInput();
      const t = e.touches[0];
      if (!t) return;
      const dx = Math.abs(t.clientX - touchX);
      const dy = Math.abs(t.clientY - touchY);
      if (dy > 6 && dy > dx) byHand();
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
    // touch events, not pointer events: a pointer is cancelled as soon as the finger scrolls
    const onDown = () => {
      touching = true;
      judge();
    };
    const onUp = (e: TouchEvent) => {
      if (!touching || e.touches.length) return;
      touching = false;
      until = performance.now() + AFTER_MS;
      judge();
    };
    const onScroll = () => {
      until = performance.now() + AFTER_MS;
      judge();
    };
    /** The list's own scroll area (scrollbar dragged, keys): by hand when the trader just did something. */
    const onVScroll = () => {
      if (performance.now() - lastInput < INPUT_MS) byHand();
      else onScroll();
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
    const ups = ["touchend", "touchcancel"] as const;
    win.addEventListener("pointerenter", onEnter);
    win.addEventListener("pointerleave", onLeave);
    win.addEventListener("focusin", onFocusIn);
    win.addEventListener("focusout", onFocusOut);
    touchRoot.addEventListener("touchstart", onDown, { capture: true, passive: true });
    touchRoot.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    touchRoot.addEventListener("touchmove", onTouchMove, { capture: true, passive: true });
    // the wheel anywhere in the list's scroll area; a press on the scrollbar, or keys, before it moves
    const inputRoot: EventTarget = scroller ?? window;
    inputRoot.addEventListener("wheel", onWheel as EventListener, { passive: true });
    inputRoot.addEventListener("pointerdown", onPointerInput as EventListener, { passive: true });
    inputRoot.addEventListener("keydown", onInput);
    for (const t of ups) window.addEventListener(t, onUp, { passive: true });
    const vScroller: EventTarget = scroller ?? window;
    vScroller.addEventListener("scroll", onVScroll, { passive: true });
    const scrollers: EventTarget[] = (extraScrollRefs ?? [])
      .map((r) => r.current)
      .filter((el): el is HTMLElement => !!el && el !== scroller);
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
      touchRoot.removeEventListener("touchstart", onDown, { capture: true });
      touchRoot.removeEventListener("touchstart", onTouchStart, { capture: true });
      touchRoot.removeEventListener("touchmove", onTouchMove, { capture: true });
      inputRoot.removeEventListener("wheel", onWheel as EventListener);
      inputRoot.removeEventListener("pointerdown", onPointerInput as EventListener);
      inputRoot.removeEventListener("keydown", onInput);
      for (const t of ups) window.removeEventListener(t, onUp);
      vScroller.removeEventListener("scroll", onVScroll);
      for (const el of scrollers) el.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", judge);
    };
    // the scrollers are the same elements for the list's whole life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef, winRef]);
  useEffect(() => judgeRef.current(), [hold]);

  return { heldRef, suspendedRef, judgeRef, focusedRef, onHeldRef, mouseOnlyRef, manualRef };
}
