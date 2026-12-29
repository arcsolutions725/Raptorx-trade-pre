"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { hrefForStack, STACK_STUDIO_HREF } from "@/lib/appRoutes";
import type { StackRecord } from "@/lib/stacks/server";

type Node = { st: StackRecord; r: number; x: number; y: number };

function seeded(seed: string) {
  let x = 0;
  for (const c of seed) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function StackGraph({ stacks }: { stacks: StackRecord[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 });
  const byId = useMemo(() => new Map(stacks.map((s) => [s.id, s])), [stacks]);
  const bySlug = useMemo(() => new Map(stacks.map((s) => [s.slug, s])), [stacks]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 520 }));
    ro.observe(el);
    setSize({ w: el.clientWidth || 800, h: el.clientHeight || 520 });
    return () => ro.disconnect();
  }, []);

  const nodes = useMemo(() => {
    const W = size.w;
    const H = size.h;
    const maxF = Math.max(...stacks.map((s) => s.followersCount || 0), 1);
    const rootOf = (st: StackRecord) => {
      let x = st;
      const seen = new Set<string>();
      while (x.forkedFromId && byId.get(x.forkedFromId) && !seen.has(x.id)) {
        seen.add(x.id);
        x = byId.get(x.forkedFromId)!;
      }
      return x;
    };
    const roots = [...new Set(stacks.map((s) => rootOf(s).slug))];
    const R = (st: StackRecord) => 22 + Math.sqrt((st.followersCount || 0) / maxF) * 46;
    const N: Node[] = stacks.map((st) => {
      const f = Math.max(0, roots.indexOf(rootOf(st).slug));
      const a = (f / Math.max(roots.length, 1)) * Math.PI * 2;
      const d = Math.min(W, H) * 0.3;
      const r = seeded(st.slug);
      return { st, r: R(st), x: W / 2 + Math.cos(a) * d + (r() - 0.5) * 60, y: H / 2 + Math.sin(a) * d + (r() - 0.5) * 60 };
    });
    const map = Object.fromEntries(N.map((n) => [n.st.id, n]));
    const E = N.filter((n) => n.st.forkedFromId && map[n.st.forkedFromId]).map((n) => [map[n.st.forkedFromId!], n] as const);
    for (let k = 0; k < 220; k++) {
      const cool = 1 - k / 220;
      for (let i = 0; i < N.length; i++) {
        for (let j = i + 1; j < N.length; j++) {
          const a = N[i];
          const b = N[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 1;
          const min = a.r + b.r + 34;
          if (d < min * 1.9) {
            const f = ((min * 1.9 - d) / d) * 0.06;
            dx *= f;
            dy *= f;
            a.x -= dx;
            a.y -= dy;
            b.x += dx;
            b.y += dy;
          }
        }
      }
      E.forEach(([a, b]) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const want = a.r + b.r + 50;
        const f = ((d - want) / d) * 0.08;
        a.x += dx * f;
        a.y += dy * f;
        b.x -= dx * f;
        b.y -= dy * f;
      });
      N.forEach((n) => {
        n.x += (W / 2 - n.x) * 0.004 * cool;
        n.y += (H / 2 - n.y) * 0.006 * cool;
        n.x = Math.max(n.r + 8, Math.min(W - n.r - 8, n.x));
        n.y = Math.max(n.r + 8, Math.min(H - n.r - 18, n.y));
      });
    }
    return { N, E };
  }, [stacks, size, byId]);

  const selected = sel ? bySlug.get(sel) ?? stacks.find((s) => s.slug === sel) ?? null : null;
  const kids = selected ? stacks.filter((s) => s.forkedFromId === selected.id) : [];
  const parent = selected?.forkedFromId ? byId.get(selected.forkedFromId) : null;

  return (
    <div className="bm-wrap">
      <div
        className="bm"
        ref={wrapRef}
        role="img"
        aria-label={`Bubble map of ${stacks.length} Stacks and their forks`}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("[data-bm]")) return;
          const sx = e.clientX - zoom.x;
          const sy = e.clientY - zoom.y;
          const mv = (ev: PointerEvent) => setZoom((z) => ({ ...z, x: ev.clientX - sx, y: ev.clientY - sy }));
          const up = () => {
            window.removeEventListener("pointermove", mv);
            window.removeEventListener("pointerup", up);
          };
          window.addEventListener("pointermove", mv);
          window.addEventListener("pointerup", up);
        }}
      >
        <svg className="bm-svg" viewBox={`0 0 ${size.w} ${size.h}`} width={size.w} height={size.h}>
          <g className="bm-pan" transform={`translate(${zoom.x} ${zoom.y}) scale(${zoom.k})`}>
            {nodes.E.map(([a, b]) => (
              <line key={`${a.st.id}-${b.st.id}`} className={`bm-e${sel && (a.st.slug === sel || b.st.slug === sel) ? " is-on" : ""}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            ))}
            {nodes.N.map((n) => (
              <g
                key={n.st.id}
                className={`bm-n${n.st.approved ? " is-appr" : ""}${sel === n.st.slug ? " is-sel" : ""}${sel && sel !== n.st.slug ? " is-dim" : ""}`}
                transform={`translate(${n.x} ${n.y})`}
                data-bm={n.st.slug}
                tabIndex={0}
                role="button"
                aria-label={`${n.st.name}, ${n.st.followersCount} followers`}
                onClick={() => setSel(n.st.slug)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSel(n.st.slug);
                  }
                }}
              >
                <circle className="bm-glow" r={n.r * 1.7} fill="rgba(255,184,0,.18)" />
                <circle className="bm-bg" r={n.r - 3} />
                <circle className="bm-shade" r={n.r - 3} />
                <circle className="bm-ring" r={n.r} stroke="var(--rx-gold)" />
                {n.st.approved ? <circle className="bm-appr" r={n.r + 6} /> : null}
                <text className="bm-t" y={n.r > 40 ? -2 : n.r + 14}>
                  {n.st.name.length > 16 ? `${n.st.name.slice(0, 15)}…` : n.st.name}
                </text>
                <text className="bm-v" y={n.r > 40 ? 15 : 4} fill="var(--rx-gold-hi)">
                  {n.st.followersCount}
                </text>
              </g>
            ))}
          </g>
        </svg>
      </div>
      {selected ? (
        <aside className="bm-card is-open" aria-live="polite">
          <button type="button" className="rx-icon-btn rx-icon-btn--s bm-card__x" aria-label={`Close ${selected.name}`} onClick={() => setSel(null)}>
            ✕
          </button>
          <div className="bm-card__in">
            <span className="sc__top">
              {selected.approved ? <span className="sc__appr">Approved</span> : null}
              {selected.tag ? <span className="sc__tag">{selected.tag}</span> : null}
            </span>
            <h3>{selected.name}</h3>
            <span className="sc__by">@{selected.ownerName}</span>
            <div className="bm-card__k">
              <span>
                <b className="rx-num">{selected.followersCount}</b>
                <small>followers</small>
              </span>
              <span>
                <b className="rx-num">{selected.forksCount}</b>
                <small>forks</small>
              </span>
              <span>
                <b className="rx-num">{selected.items.length}</b>
                <small>positions</small>
              </span>
            </div>
            <p className="bm-card__f">
              {parent ? `Forked from ${parent.name}` : "Original Stack"}
              {kids.length ? ` · ${kids.length} fork${kids.length > 1 ? "s" : ""}` : ""}
            </p>
            <div className="bm-card__a">
              <Link className="rx-btn rx-btn--primary rx-btn--s" href={hrefForStack(selected.slug)}>
                Open Stack
              </Link>
              <Link className="rx-btn rx-btn--secondary rx-btn--s" href={`${STACK_STUDIO_HREF}?fork=${selected.slug}`}>
                Fork
              </Link>
            </div>
          </div>
        </aside>
      ) : null}
      <div className="bm-legend rx-small">
        <span>
          <i className="bm-l bm-l--size" />
          Size: followers
        </span>
        <span>
          <i className="bm-l bm-l--fork" />
          Fork link
        </span>
        <span>
          <i className="bm-l bm-l--appr" />
          Approved Creator
        </span>
      </div>
      <div className="bm-zoom" role="group" aria-label="Zoom">
        <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Zoom in" onClick={() => setZoom((z) => ({ ...z, k: Math.min(2.6, z.k * 1.2) }))}>
          +
        </button>
        <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Zoom out" onClick={() => setZoom((z) => ({ ...z, k: Math.max(0.6, z.k * 0.83) }))}>
          −
        </button>
        <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Reset view" onClick={() => setZoom({ k: 1, x: 0, y: 0 })}>
          ↺
        </button>
      </div>
    </div>
  );
}
