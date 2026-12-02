"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "./motion";

/**
 * The landing wrapper (the prototype's `<body class="lp">`). Runs the page-wide parts of
 * design/js/landing.js: reveal-on-scroll and the primary-button ring.
 */
export default function LandingRoot({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  // fade content in as it reaches the viewport
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const els = Array.from(root.querySelectorAll<HTMLElement>(".reveal"));
    if (prefersReducedMotion()) {
      els.forEach((el) => el.classList.add("is-in"));
      return;
    }
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  // PRIMARY RING: only one primary button carries the circling border at a time.
  // A primary button in the page content wins while it is on screen (the most visible one if several);
  // when none is on screen, the header "Enter" takes the ring.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const header = root.querySelector<HTMLElement>(".lp-enter.js-ring");
    const inPage = Array.from(root.querySelectorAll<HTMLElement>(".js-ring")).filter((b) => b !== header);
    if (!header || !inPage.length) return;
    const all = [header, ...inPage];
    const ratio = new Map<Element, number>();
    const pick = () => {
      let best: HTMLElement | null = null;
      let bestR = 0;
      for (const b of inPage) {
        const r = ratio.get(b) || 0;
        if (r > bestR + 0.01) {
          best = b;
          bestR = r;
        }
      }
      const winner = best && bestR >= 0.5 ? best : header;
      all.forEach((b) => b.classList.toggle("is-ring", b === winner));
    };
    const io = new IntersectionObserver(
      (es) => {
        es.forEach((e) => ratio.set(e.target, e.isIntersecting ? e.intersectionRatio : 0));
        pick();
      },
      // ignore the strip under the fixed header
      { threshold: [0, 0.25, 0.5, 0.75, 1], rootMargin: "-64px 0px 0px 0px" },
    );
    inPage.forEach((b) => io.observe(b));
    pick();
    return () => {
      io.disconnect();
      all.forEach((b) => b.classList.remove("is-ring"));
    };
  }, []);

  // IMAGE RETRY: a network switch (VPN, Wi-Fi) cancels every open request, and an <img> cut off
  // that way stays broken until a reload. Give each landing image two more tries, a little apart.
  // Event-driven only: nothing runs unless an image fails.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const tries = new WeakMap<HTMLImageElement, number>();
    const timers = new Set<number>();
    const retry = (img: HTMLImageElement) => {
      const n = tries.get(img) ?? 0;
      const src = img.getAttribute("src");
      if (n >= 2 || !src || src.startsWith("data:")) return;
      tries.set(img, n + 1);
      const t = window.setTimeout(() => {
        timers.delete(t);
        if (!img.isConnected) return;
        // a new URL, so the browser fetches again instead of reusing the failed request
        const u = new URL(src, window.location.href);
        u.searchParams.set("retry", String(n + 1));
        if (img.srcset) img.srcset = img.srcset; // a srcset image picks its file again
        img.src = u.href;
      }, 1500 * (n + 1));
      timers.add(t);
    };
    const onError = (e: Event) => {
      if (e.target instanceof HTMLImageElement) retry(e.target);
    };
    // `error` does not bubble; listening in the capture phase still sees it
    root.addEventListener("error", onError, true);
    // images that failed before this ran (during hydration)
    root.querySelectorAll("img").forEach((img) => {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) retry(img);
    });
    return () => {
      root.removeEventListener("error", onError, true);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  return (
    <div className="lp" ref={ref}>
      {children}
    </div>
  );
}
