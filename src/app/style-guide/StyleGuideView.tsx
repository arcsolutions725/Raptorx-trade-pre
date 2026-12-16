"use client";

import { useEffect, useRef } from "react";
import { STYLE_GUIDE_HTML, STYLE_SPRITE } from "./guideHtml";

/** Design-system page. Markup matches the approved prototype and the colours come from raptorx-ds.css. */
export function StyleGuideView() {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const computed = getComputedStyle(document.documentElement);
    root.querySelectorAll<HTMLElement>(".sg-val").forEach((el) => {
      const name = el.dataset.var;
      if (!name) return;
      el.textContent = computed.getPropertyValue(name).trim().toUpperCase();
    });
  }, []);

  return (
    <div className="rx-app-bg" style={{ minHeight: "100vh" }}>
      <div dangerouslySetInnerHTML={{ __html: STYLE_SPRITE }} />
      <div ref={rootRef} dangerouslySetInnerHTML={{ __html: STYLE_GUIDE_HTML }} />
    </div>
  );
}
