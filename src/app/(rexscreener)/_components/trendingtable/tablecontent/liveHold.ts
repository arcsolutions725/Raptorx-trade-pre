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
    let timer = 0;
    const judge = () => {
      const now = performance.now();
      const stop =
        touching || popup || focusedRef.current || holdRef.current || document.hidden || now < until;
      const next = stop || hovered || suspendedRef.current;
      mouseOnlyRef.current = next && !stop;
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
    for (const t of ups) window.addEventListener(t, onUp, { passive: true });
    const scrollers: EventTarget[] = [scroller ?? window, ...(extraScrollRefs ?? []).map((r) => r.current)].filter(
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
      touchRoot.removeEventListener("touchstart", onDown, { capture: true });
      for (const t of ups) window.removeEventListener(t, onUp);
      for (const el of scrollers) el.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", judge);
    };
    // the scrollers are the same elements for the list's whole life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef, winRef]);
  useEffect(() => judgeRef.current(), [hold]);

  return { heldRef, suspendedRef, judgeRef, focusedRef, onHeldRef, mouseOnlyRef };
}
