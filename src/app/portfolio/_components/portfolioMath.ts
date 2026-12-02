import type { PortfolioRange } from "@/lib/contracts/portfolio";

/** "all", or one wallet address */
export const ALL_WALLETS = "all";

export type SeriesPoint = { t: number; v: number };

/* ---------------- formatting (design/js/portfolio.js) ---------------- */

export const fmt = (n: number, d = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const usd = (n: number) => (n < 0 ? "-$" : "$") + fmt(Math.abs(n), Math.abs(n) < 1 && n !== 0 ? 4 : 2);
const sgn = (n: number) => (n >= 0 ? "+" : "-");
export const pnlUsd = (n: number) => sgn(n) + "$" + fmt(Math.abs(n));
export const pct = (n: number) => sgn(n) + fmt(Math.abs(n)) + "%";
export const priceFmt = (n: number) =>
  "$" + (n >= 1 ? fmt(n, 2) : n > 0 ? n.toPrecision(3) : "0.00");
export const amtFmt = (n: number) => (n >= 1000 ? fmt(n, 0) : n >= 1 ? fmt(n, 2) : n >= 0.0001 ? fmt(n, 4) : n > 0 ? n.toPrecision(2) : "0");

export function tickLabel(range: PortfolioRange, tSec: number): string {
  const d = new Date(tSec * 1000);
  return range === "24H"
    ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: range === "ALL" ? "numeric" : undefined });
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Same-origin copy of a remote logo (next/image), so canvas exports stay untainted. */
export const proxiedImage = (url: string, w = 128) => `/_next/image?url=${encodeURIComponent(url)}&w=${w}&q=75`;
