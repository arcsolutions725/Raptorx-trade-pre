"use client";

/**
 * The chart's timeframe in the chart head: a button with the current one ("15m") that opens the list of all of
 * them, grouped by seconds, minutes, hours and days. Arrow keys, Home / End, Enter, Esc.
 * Styles: styles/pages/token.css (.rx-frm).
 */

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { Check, ChevronDown } from "lucide-react";
import { CHART_FRAMES, chartFrame, type ChartFrameId } from "@/lib/chartFrames";

const MENU_W = 216;
const GAP = 8;

type Box = { left: number; top: number; maxH: number };

export function ChartFrameMenu({
  value,
  onChange,
}: {
  value: ChartFrameId;
  onChange: (id: ChartFrameId) => void;
}) {
  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const current = chartFrame(value);

  const close = useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) btnRef.current?.focus({ preventScroll: true });
  }, []);

  // under the button, inside the window (the chart's own box would cut it off)
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const top = r.bottom + GAP;
      setBox({
        left: Math.round(Math.max(GAP, Math.min(window.innerWidth - MENU_W - GAP, r.left))),
        top: Math.round(top),
        maxH: Math.max(180, Math.round(window.innerHeight - top - GAP)),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (listRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    // the capture phase: Esc closes the list, not the full-screen chart behind it
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  const placed = box !== null;
  useEffect(() => {
    if (!open || !placed) return;
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setActive(Math.max(0, CHART_FRAMES.findIndex((f) => f.id === value)));
    setBox(null);
    setOpen(true);
  };
  const pick = (i: number) => {
    const f = CHART_FRAMES[i];
    if (f) onChange(f.id);
    close(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={clsx("rx-frm", open && "is-open")}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (open || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          show();
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Chart timeframe: ${current.name}`}
      >
        {current.id}
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      {open && box
        ? createPortal(
            <ul
              ref={listRef}
              id={id}
              role="listbox"
              tabIndex={-1}
              aria-label="Chart timeframe"
              aria-activedescendant={`${id}-${active}`}
              className="rx-frm__list"
              style={{ left: box.left, top: box.top, maxHeight: box.maxH, width: MENU_W }}
              onKeyDown={(e) => {
                const last = CHART_FRAMES.length - 1;
                if (e.key === "ArrowDown") setActive((i) => (i >= last ? 0 : i + 1));
                else if (e.key === "ArrowUp") setActive((i) => (i <= 0 ? last : i - 1));
                else if (e.key === "Home") setActive(0);
                else if (e.key === "End") setActive(last);
                else if (e.key === "Enter" || e.key === " ") pick(active);
                else if (e.key === "Tab") return close(false);
                else return;
                e.preventDefault();
              }}
            >
              {CHART_FRAMES.map((f, i) => (
                <Fragment key={f.id}>
                  {i === 0 || CHART_FRAMES[i - 1].group !== f.group ? (
                    <li role="presentation" className="rx-frm__group">
                      {f.group}
                    </li>
                  ) : null}
                  <li
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={f.id === value}
                    className={clsx("rx-frm__item", i === active && "is-active")}
                    onPointerMove={() => setActive(i)}
                    onClick={() => pick(i)}
                  >
                    <b className="rx-num">{f.id}</b>
                    <span>{f.name}</span>
                    {f.id === value ? <Check className="size-3.5" aria-hidden="true" /> : null}
                  </li>
                </Fragment>
              ))}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}
