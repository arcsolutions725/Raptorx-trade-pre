"use client";

import {
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/**
 * Hover the live bar, then drag the duplicated track either way.
 * The CSS loop stays paused for the drag and starts again once the pointer leaves.
 * A drag does not follow through into the item link.
 */
export function useTickerDrag() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; origin: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const track = () =>
    viewportRef.current?.querySelector<HTMLElement>(".rx-ticker__track") ?? null;

  const resume = () => {
    if (drag.current) return;
    const el = track();
    if (!el) return;
    el.style.animation = "";
    el.style.transform = "";
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = track();
    if (!el) return;
    const raw = getComputedStyle(el).transform;
    const x = raw && raw !== "none" ? new DOMMatrixReadOnly(raw).m41 : 0;
    el.style.animation = "none";
    el.style.transform = `translateX(${x}px)`;
    drag.current = { x: e.clientX, origin: x, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = track();
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 4) d.moved = true;
    const half = el.scrollWidth / 2;
    let next = d.origin + dx;
    if (half > 1) {
      while (next > 0) next -= half;
      while (next < -half) next += half;
    }
    el.style.transform = `translateX(${next}px)`;
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>) => {
    const moved = !!drag.current?.moved;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const box = viewportRef.current?.getBoundingClientRect();
    const inside =
      !!box &&
      e.clientX >= box.left &&
      e.clientX <= box.right &&
      e.clientY >= box.top &&
      e.clientY <= box.bottom;
    if (!inside) resume();
    if (moved) suppressClick.current = true;
  };

  const onClickCapture = (e: ReactMouseEvent) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return {
    viewportRef,
    onPointerDown,
    onPointerMove,
    onPointerUp: finish,
    onPointerCancel: finish,
    onPointerLeave: resume,
    onClickCapture,
  };
}
