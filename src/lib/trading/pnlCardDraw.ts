/**
 * Draws the PnL card (designer PR #9, design/js/universal.js RXPnlCard.draw) on a canvas.
 * The share dialog and the Sold confirmation both call this, so the two previews match.
 * The image people download from Portfolio is still made on the server (api/og/pnl), in this same layout.
 */
import {
  CARD_GOLD,
  CARD_H,
  CARD_TEXT_L,
  CARD_TEXT_R,
  CARD_TEXT_W,
  CARD_TEXT_X,
  CARD_W,
} from "./cardDesign";

export type PnlCardDraw = {
  /** "AERO-USD", or "Total portfolio". */
  title: string;
  /** Token symbol. Set on a token card so the logo circle is drawn even if the image fails. */
  sym?: string | null;
  /** Token logo URL, already same-origin. Omitted on a portfolio card. */
  logo?: string | null;
  up: boolean;
  /** The big percentage, e.g. "+12.40%". */
  big: string;
  /** The dollar line under it. Empty hides the line. */
  usd?: string;
  /** "30D PNL", "All-time PNL", "Realized PNL". */
  label: string;
  a: [string, string];
  b: [string, string];
  /** Referral code printed on the card. Empty prints "Trade on RaptorX". */
  code?: string;
  date?: Date;
};

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();
function loadImg(src: string) {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res) => {
      const i = new window.Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

const font = (weight: number, px: number) => `${weight} ${px}px "Instrument Sans", system-ui, sans-serif`;

function fit(c: CanvasRenderingContext2D, text: string, weight: number, px: number, max: number) {
  let s = px;
  c.font = font(weight, s);
  while (c.measureText(text).width > max && s > 20) {
    s -= 2;
    c.font = font(weight, s);
  }
  return s;
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function stamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} · ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export async function drawPnlCard(cv: HTMLCanvasElement, d: PnlCardDraw) {
  const c = cv.getContext("2d");
  if (!c) return;
  cv.width = CARD_W;
  cv.height = CARD_H;
  try {
    await Promise.all(
      ['700 140px "Instrument Sans"', '600 40px "Instrument Sans"', '500 30px "Instrument Sans"'].map((f) => document.fonts.load(f)),
    );
  } catch {
    /* system fonts */
  }
  const [art, logo, tok] = await Promise.all([
    loadImg(`/images/pnl/art-${d.up ? "profit" : "loss"}.webp`),
    loadImg("/images/pnl/logo.webp"),
    d.logo ? loadImg(d.logo) : Promise.resolve(null),
  ]);

  const X = CARD_TEXT_X;
  const L = CARD_TEXT_L;
  const R = CARD_TEXT_R;
  const CW = CARD_TEXT_W;
  const c1 = d.up ? "#86F7C0" : "#FF9A8A";
  const c2 = d.up ? "#2FD58A" : "#EE4A43";
  const spaced = (px: number) => {
    if ("letterSpacing" in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`;
  };

  c.clearRect(0, 0, CARD_W, CARD_H);
  c.fillStyle = "#071311";
  c.fillRect(0, 0, CARD_W, CARD_H);
  if (art) c.drawImage(art, 0, 0, CARD_W, CARD_H);

  c.textAlign = "center";
  c.textBaseline = "middle";
  spaced(0);
  if (logo) c.drawImage(logo, X - 125, 56, 250, 250);

  const tokenCard = Boolean(d.sym);
  const ps = fit(c, d.title, 700, 66, CW - (tokenCard ? 88 : 0));
  const tw = c.measureText(d.title).width;
  const iw = tokenCard ? 70 + 18 : 0;
  const x0 = X - (tw + iw) / 2;
  if (tokenCard) {
    c.save();
    c.beginPath();
    c.arc(x0 + 35, 369, 35, 0, Math.PI * 2);
    c.fillStyle = tok ? "#fff" : "#1c2c28";
    c.fill();
    c.clip();
    if (tok) {
      c.drawImage(tok, x0, 334, 70, 70);
    } else {
      c.fillStyle = "#F5F3F0";
      c.textAlign = "center";
      c.font = font(700, 24);
      c.fillText(String(d.sym).slice(0, 2).toUpperCase(), x0 + 35, 371);
    }
    c.restore();
  }
  c.fillStyle = "#F5F3F0";
  c.textAlign = "left";
  c.font = font(700, ps);
  c.fillText(d.title, x0 + iw, 371);
  c.textAlign = "center";

  c.font = font(600, 32);
  const pw = c.measureText("Spot").width + 48;
  roundRect(c, X - pw / 2, 434, pw, 61, 14);
  c.fillStyle = "rgba(233,196,106,.10)";
  c.fill();
  c.strokeStyle = "rgba(233,196,106,.45)";
  c.lineWidth = 1.5;
  c.stroke();
  c.fillStyle = CARD_GOLD;
  c.fillText("Spot", X, 466);

  const lab = d.label.toUpperCase();
  c.font = font(600, 26);
  spaced(6);
  const lw = c.measureText(lab).width;
  c.fillStyle = CARD_GOLD;
  c.fillText(lab, X + 3, 582);
  spaced(0);
  (
    [
      [L, X - lw / 2 - 26, 0, 0.6],
      [X + lw / 2 + 26, R, 0.6, 0],
    ] as const
  ).forEach(([a, b, o1, o2]) => {
    const g = c.createLinearGradient(a, 0, b, 0);
    g.addColorStop(0, `rgba(233,196,106,${o1})`);
    g.addColorStop(1, `rgba(233,196,106,${o2})`);
    c.fillStyle = g;
    c.fillRect(a, 581, b - a, 1.5);
  });

  fit(c, d.big, 700, 140, CW);
  const g = c.createLinearGradient(0, 625, 0, 745);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  c.save();
  c.shadowColor = d.up ? "rgba(47,213,138,.35)" : "rgba(238,74,67,.35)";
  c.shadowBlur = 44;
  c.fillStyle = g;
  spaced(-4);
  c.fillText(d.big, X, 690);
  c.restore();
  spaced(0);
  if (d.usd) {
    c.font = font(600, 52);
    c.fillStyle = c1;
    c.fillText(d.usd, X, 803);
  }

  c.fillStyle = "rgba(255,255,255,.12)";
  c.fillRect(L, 890, CW, 1.5);
  c.fillRect(L, 1064, CW, 1.5);
  c.fillRect(X - 0.75, 890, 1.5, 175);
  (
    [
      [d.a, 795],
      [d.b, 1105],
    ] as const
  ).forEach(([[k, v], cx]) => {
    c.font = font(500, 30);
    c.fillStyle = CARD_GOLD;
    c.fillText(k, cx, 944);
    fit(c, v, 600, 44, CW / 2 - 30);
    c.fillStyle = "#F5F3F0";
    c.fillText(v, cx, 1004);
  });

  if (d.code) {
    c.font = font(600, 40);
    c.fillStyle = "#F5F3F0";
    c.fillText("Hunt With My Code", X, 1276);
    const cg = c.createLinearGradient(0, 1310, 0, 1414);
    cg.addColorStop(0, "#FFE29A");
    cg.addColorStop(1, "#E5A93A");
    fit(c, d.code, 700, 104, CW);
    spaced(6);
    c.fillStyle = cg;
    c.fillText(d.code, X + 3, 1364);
    spaced(0);
  } else {
    c.font = font(600, 40);
    c.fillStyle = "#F5F3F0";
    c.fillText("Trade on RaptorX", X, 1364);
  }
  c.font = font(500, 44);
  c.fillStyle = "#F5F3F0";
  c.fillText("raptorx.trade", X, 1453);
  c.font = font(500, 30);
  c.fillStyle = "#9FA39E";
  c.fillText(stamp(d.date ?? new Date()), X, 1526);
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
}
