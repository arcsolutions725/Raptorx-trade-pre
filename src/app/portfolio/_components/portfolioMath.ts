import type { PortfolioRange } from "@/lib/contracts/portfolio";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { thumbUrl } from "@/lib/thumb";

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

/**
 * Same-origin copy of a token logo, so the PNL canvas can draw it and still export.
 * `/_next/image` rejects these remote URLs, which left the card with the name and no logo.
 */
export function proxiedImage(url: string, w = 128): string | null {
  if (url.startsWith("/")) return url;
  const proxied = thumbUrl(url, w);
  return proxied.startsWith("/api/thumb?") ? proxied : null;
}

/** Logo for a token card: the known image, else DexScreener's image for that contract. */
export function tokenCardLogo(logoUrl: string | null | undefined, address?: string | null): string | null {
  if (logoUrl) {
    const proxied = proxiedImage(logoUrl);
    if (proxied) return proxied;
  }
  const fallback = address ? dexScreenerTokenImageUrl("base", address) : undefined;
  return fallback ? proxiedImage(fallback) : null;
}
