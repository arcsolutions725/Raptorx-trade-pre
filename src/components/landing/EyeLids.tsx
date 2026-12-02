"use client";

import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "./motion";

// The hero eye blinks: two scaly lids slide over it and back. Drawn on a canvas on top of the photo, and only
// during a blink, so between blinks it costs nothing. Coordinates are those of eye.webp (640 x 640).
const SIZE = 640;
const X0 = 88;
const X1 = 574;
const STEP = 2;
/** The edge of the eye in the photo, left corner to right corner. */
const UPPER = [[88, 270], [100, 238], [115, 209], [140, 179], [170, 154], [205, 135], [245, 122], [290, 114], [330, 112], [370, 115], [410, 123], [445, 136], [475, 153], [503, 177], [526, 205], [543, 238], [558, 275], [574, 300]];
const LOWER = [[88, 270], [97, 307], [108, 342], [128, 381], [155, 415], [190, 447], [230, 471], [275, 487], [320, 493], [365, 489], [408, 477], [448, 457], [482, 431], [512, 399], [535, 365], [554, 332], [574, 300]];
/** Where the lids meet, as a share of the opening from the top. */
const MEET = 0.76;

const CLOSE_MS = 130;
const HOLD_MS = 70;
const OPEN_MS = 260;

const edge = (pts: number[][], x: number) => {
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      return ay + ((by - ay) * (x - ax)) / (bx - ax);
    }
  }
  return pts[pts.length - 1][1];
};

const COLS: { x: number; top: number; bottom: number; meet: number }[] = [];
for (let x = X0; x < X1; x += STEP) {
  const top = edge(UPPER, x + STEP / 2);
  const bottom = edge(LOWER, x + STEP / 2);
  COLS.push({ x, top, bottom, meet: top + (bottom - top) * MEET });
}

/** 0 = open, 1 = closed, at `ms` into a blink. */
const closedAt = (ms: number) => {
  if (ms < CLOSE_MS) return 1 - Math.pow(1 - ms / CLOSE_MS, 2.2);
  if (ms < CLOSE_MS + HOLD_MS) return 1;
  const k = Math.min(1, (ms - CLOSE_MS - HOLD_MS) / OPEN_MS);
  return 1 - k * k * (3 - 2 * k);
};

function drawLids(ctx: CanvasRenderingContext2D, down: CanvasImageSource, up: CanvasImageSource, texH: number, b: number) {
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, SIZE, SIZE);
  if (b <= 0) return;
  const uy = (c: (typeof COLS)[number]) => c.top + (c.meet - c.top) * b;
  const ly = (c: (typeof COLS)[number]) => c.bottom - (c.bottom - c.meet) * b;
  const trace = (y: (c: (typeof COLS)[number]) => number) => {
    ctx.beginPath();
    COLS.forEach((c, i) => (i ? ctx.lineTo(c.x + STEP / 2, y(c)) : ctx.moveTo(c.x, y(c))));
  };

  ctx.save();
  ctx.beginPath();
  UPPER.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  for (let i = LOWER.length - 1; i >= 0; i--) ctx.lineTo(LOWER[i][0], LOWER[i][1]);
  ctx.closePath();
  ctx.clip();

  // the skin: the texture moves with the lid's edge, it is never stretched
  for (const c of COLS) {
    const u = uy(c) - c.top;
    const l = c.bottom - ly(c);
    if (u > 0.5) ctx.drawImage(down, c.x - X0, texH - u, STEP, u, c.x, c.top, STEP, u);
    if (l > 0.5) ctx.drawImage(up, c.x - X0, 0, STEP, l, c.x, c.bottom - l, STEP, l);
  }
  // light on the lids: round over the eyeball, dark under the brow and in the corners
  ctx.globalCompositeOperation = "source-atop";
  const round = ctx.createRadialGradient(345, 262, 20, 330, 300, 262);
  round.addColorStop(0, "rgba(255,176,84,.1)");
  round.addColorStop(0.42, "rgba(20,8,2,.1)");
  round.addColorStop(0.8, "rgba(6,2,0,.62)");
  round.addColorStop(1, "rgba(2,0,0,.92)");
  ctx.fillStyle = round;
  ctx.fillRect(0, 0, SIZE, SIZE);
  const brow = ctx.createLinearGradient(0, 112, 0, 240);
  brow.addColorStop(0, "rgba(0,0,0,.72)");
  brow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = brow;
  ctx.fillRect(0, 100, SIZE, 150);

  // the shadow the upper lid throws on the eyeball
  ctx.globalCompositeOperation = "destination-over";
  for (const [w, a] of [[16, 0.5], [34, 0.28], [60, 0.18]]) {
    trace((c) => uy(c) + w * 0.18);
    ctx.lineWidth = w;
    ctx.strokeStyle = `rgba(0,0,0,${a})`;
    ctx.stroke();
  }
  // the wet rims
  ctx.globalCompositeOperation = "source-over";
  ctx.lineJoin = "round";
  trace((c) => uy(c) - 1);
  ctx.lineWidth = 9;
  ctx.strokeStyle = "rgba(8,3,1,.92)";
  ctx.stroke();
  trace((c) => uy(c) - 7);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,186,110,.3)";
  ctx.stroke();
  trace((c) => ly(c) + 2);
  ctx.lineWidth = 6;
  ctx.strokeStyle = "rgba(8,3,1,.85)";
  ctx.stroke();
  ctx.restore();
}

/** The lids of the hero eye (see HeroRadar). */
export default function EyeLids() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx || prefersReducedMotion()) return;
    let raf = 0;
    let timer = 0;
    let gone = false;
    let onScreen = true;
    const img = new Image();

    const ready = () => {
      if (gone) return;
      // the same skin, rows from the edge up for the upper lid
      const flipped = document.createElement("canvas");
      flipped.width = img.naturalWidth;
      flipped.height = img.naturalHeight;
      const f = flipped.getContext("2d");
      if (!f) return;
      f.translate(0, flipped.height);
      f.scale(1, -1);
      f.drawImage(img, 0, 0);

      const blink = (then: () => void) => {
        const t0 = performance.now();
        const frame = (now: number) => {
          const ms = now - t0;
          drawLids(ctx, flipped, img, img.naturalHeight, closedAt(Math.max(0, ms)));
          if (ms < CLOSE_MS + HOLD_MS + OPEN_MS) raf = requestAnimationFrame(frame);
          else {
            ctx.clearRect(0, 0, SIZE, SIZE);
            then();
          }
        };
        raf = requestAnimationFrame(frame);
      };
      const wait = (ms: number) => {
        timer = window.setTimeout(() => {
          if (!onScreen || document.hidden) return wait(1200);
          // now and then it blinks twice
          blink(() => (Math.random() < 0.22 ? (timer = window.setTimeout(() => blink(() => wait(next())), 140)) : wait(next())));
        }, ms);
      };
      const next = () => 2600 + Math.random() * 2600;
      wait(1800);
    };

    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
    });
    io.observe(cv);
    img.onload = ready;
    // after the page itself, so the headline and the eye come first
    const load = () => {
      img.src = "/landing/eye-lid.webp";
    };
    if (document.readyState === "complete") load();
    else window.addEventListener("load", load);

    return () => {
      gone = true;
      img.onload = null;
      window.removeEventListener("load", load);
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, []);

  return <canvas className="rd__lids" ref={ref} width={SIZE} height={SIZE} />;
}
