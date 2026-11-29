"use client";

import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { prefersReducedMotion } from "./reportPageUi";

export type TocItem = { id: string; title: string };

/**
 * "On this page" (design report.html nav.toc + pages.js section spy): the report's sections, the one
 * being read marked gold. Desktop: a sticky list left of the report. Below 1024px: a sticky row of
 * pills above it that keeps the current pill in view. The page scrolls inside `scrollRoot`.
 */
export function ReportToc({
  items,
  scrollRoot,
}: {
  items: TocItem[];
  scrollRoot: RefObject<HTMLElement | null>;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [cur, setCur] = useState(0);
  const isRow = () => {
    const nav = navRef.current;
    return !!nav && getComputedStyle(nav).flexDirection === "row";
  };

  useEffect(() => {
    const root = scrollRoot.current;
    if (!root || !items.length) return;
    let raf = 0;
    const spy = () => {
      raf = 0;
      const nav = navRef.current;
      const line = root.getBoundingClientRect().top + (isRow() && nav ? nav.offsetHeight + 32 : 120);
      let c = 0;
      items.forEach((it, i) => {
        const el = document.getElementById(it.id);
        if (el && el.getBoundingClientRect().top < line) c = i;
      });
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) c = items.length - 1;
      setCur(c);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(spy);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    spy();
    return () => {
      root.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [items, scrollRoot]);

  // phones: keep the current pill in view
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || !isRow()) return;
    const a = nav.querySelectorAll<HTMLAnchorElement>("a")[cur];
    if (a) nav.scrollTo({ left: a.offsetLeft - 20, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [cur]);

  const go = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const root = scrollRoot.current;
    const el = document.getElementById(id);
    if (!root || !el) return;
    e.preventDefault();
    const nav = navRef.current;
    const offset = isRow() && nav ? nav.offsetHeight + 16 : 24;
    const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - offset;
    root.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    window.history.replaceState(window.history.state, "", `#${id}`);
  };

  return (
    <nav ref={navRef} className="rp-toc" aria-label="Report sections" hidden={!items.length}>
      <span className="rx-eyebrow">On this page</span>
      {items.map((it, i) => (
        <a
          key={it.id}
          href={`#${it.id}`}
          aria-current={i === cur ? "location" : undefined}
          onClick={(e) => go(e, it.id)}
        >
          {it.title}
        </a>
      ))}
    </nav>
  );
}
