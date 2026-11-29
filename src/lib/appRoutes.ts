/**
 * Links between the redesign's pages (design/js: token/list "Full Report" → report.html?t=SYM,
 * "Trade" / "Full Exchange" / header "Enter the Exchange" → exchange.html?to=SYM, account pages).
 * Every page links through these helpers so the routes stay in one place.
 */

import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";

/**
 * Full Report page for a token: `/report/<chain>/<address>` (design/report.html).
 * Same chain + address segments as the token page (`/base/0x…`), under `/report`.
 */
export function hrefForTokenReport(
  chain: string | null | undefined,
  address: string | null | undefined,
): string {
  const tokenHref = hrefForScreenerToken(chain, address);
  // hrefForScreenerToken falls back to the chain list when there is no address
  return tokenHref.split("/").filter(Boolean).length === 2 ? `/report${tokenHref}` : tokenHref;
}

/**
 * The Exchange page (design/exchange.html): markets on the left, swap in the middle, What's New on the
 * right. `to` = the token to buy (contract address); `chain` defaults to Base.
 */
export function hrefForExchange(opts?: { to?: string | null; chain?: string | null }): string {
  const sp = new URLSearchParams();
  const to = opts?.to?.trim();
  const chain = opts?.chain?.trim().toLowerCase();
  if (to) sp.set("to", to);
  if (chain && chain !== "base") sp.set("chain", chain);
  const q = sp.toString();
  return q ? `/exchange?${q}` : "/exchange";
}

/** The account pages, one section with tabs: Portfolio · My orders & positions · Report history. */
export const ACCOUNT_HUB = {
  portfolio: "/portfolio",
  orders: "/portfolio/orders",
  history: "/portfolio/history",
} as const;
