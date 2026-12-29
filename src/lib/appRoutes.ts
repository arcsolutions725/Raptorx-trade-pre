/**
 * Links between the redesign's pages (design/js: token/list "Full Report" → report.html?t=SYM,
 * "Trade" / "Full Exchange" / header "Enter the Exchange" → exchange.html?to=SYM, account pages).
 * Every page links through these helpers so the routes stay in one place.
 */

import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import { normalizeTokenChain, tokenChainSlug } from "@/lib/tokenChain";

/**
 * Full Report page for a token: `/report/<chain>/<address>` (design/report.html).
 * Same chain + address segments as the token page (`/base/0x…`), under `/report`. Reports saved
 * before RaptorX was Base-only keep their page (read only) under their own chain.
 *
 * `generate`: for Full Report buttons. The page then makes the report straight away when the token has
 * none yet (`?generate=1`, ReportPageView); an existing report just opens. Without it the page waits
 * for a second click on Generate (owner, 2026-12-04).
 */
export function hrefForTokenReport(
  chain: string | null | undefined,
  address: string | null | undefined,
  opts: { generate?: boolean } = {},
): string {
  const c = normalizeTokenChain(chain);
  const addr = (address ?? "").trim();
  const gen = opts.generate ? "?generate=1" : "";
  if (c && c !== "base" && addr) return `/report/${tokenChainSlug(c)}/${encodeURIComponent(addr)}${gen}`;
  const tokenHref = hrefForScreenerToken(chain, address);
  // hrefForScreenerToken falls back to the list when there is no Base token
  return tokenHref.split("/").filter(Boolean).length === 2 ? `/report${tokenHref}${gen}` : tokenHref;
}

/**
 * The full What's New page for a token: `/whats-new/<chain>/<address>` (design/whats-new.html), the page the
 * What's New popup's expand button opens. Same segments as the Full Report page.
 */
export function hrefForWhatsNew(
  chain: string | null | undefined,
  address: string | null | undefined,
): string {
  const report = hrefForTokenReport(chain, address);
  return report.startsWith("/report/") ? `/whats-new/${report.slice("/report/".length)}` : report;
}

/** A What's New read the popup just showed, so the full page opens with it instead of asking again. */
export const WHATS_NEW_CACHE_KEY = (address: string) => `rx-wn-cache:${address.trim().toLowerCase()}`;
/** How long that read is reused. */
export const WHATS_NEW_CACHE_MS = 15 * 60_000;

/**
 * The Exchange page (design/exchange.html): markets on the left, swap in the middle, What's New on the
 * right. `to` = the token to buy (contract address on Base).
 */
export function hrefForExchange(opts?: { to?: string | null }): string {
  const to = opts?.to?.trim();
  return to ? `/exchange?${new URLSearchParams({ to })}` : "/exchange";
}

/** Claw AI 5.0 Global Newsroom. */
export const CLAW_NEWSROOM_HREF = "/claw-v5";
/** Discover Stacks inside the Newsroom. */
export const CLAW_STACKS_HREF = "/claw-v5?view=stacks";
/** Stack Studio builder. */
export const STACK_STUDIO_HREF = "/stacks/studio";
/** A published Stack terminal. */
export function hrefForStack(slug: string): string {
  return `/stacks/${encodeURIComponent(slug)}`;
}

/** The account pages, one section with tabs: Portfolio · My orders & positions · Report history · Referrals. */
export const ACCOUNT_HUB = {
  portfolio: "/portfolio",
  orders: "/portfolio/orders",
  history: "/portfolio/history",
  referrals: "/portfolio/referrals",
} as const;

/**
 * My orders and positions on a venue and view. Venue "crypto": Base tokens traded with the RaptorX
 * wallet (positions · history = buys and sells · withdrawals); `token` = history of one coin.
 */
export function hrefForOrders(opts: {
  venue?: "crypto" | "polymarket" | "kalshi" | "limitless" | "myriad" | "predictfun";
  view?: "open" | "positions" | "history" | "withdrawals";
  token?: string | null;
}): string {
  const sp = new URLSearchParams();
  if (opts.view) sp.set("view", opts.view);
  if (opts.venue) sp.set("venue", opts.venue);
  if (opts.token) sp.set("token", opts.token.toLowerCase());
  const q = sp.toString();
  return q ? `${ACCOUNT_HUB.orders}?${q}` : ACCOUNT_HUB.orders;
}

/** Every buy and sell on Base (account popup "Trade history"). */
export const TRADE_HISTORY_HREF = hrefForOrders({ venue: "crypto", view: "history" });
/** Everything sent out of the RaptorX wallet. */
export const WITHDRAWALS_HREF = hrefForOrders({ venue: "crypto", view: "withdrawals" });
