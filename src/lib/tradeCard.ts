/**
 * Trade cards (designer PR #7, client request 5 Dec; design/js/universal.js RXTrade / RXActivity).
 *
 *   showTradeCard({ side: "buy", sym: "VVV", usd: 500, qty: "25.28", price: 19.78, logo })      // a swap
 *   showTradeCard({ side: "buy", usd: 100, market: "Fed cuts in December?", outcome: "Yes",
 *                   venue: "kalshi" })                                                      // a prediction
 *
 * Call it after a trade is confirmed (a swap the server recorded, a prediction order that filled), or
 * with `filled: false` when an order was placed but may still be waiting on the book. The card shows for
 * 10 s (paused while hovered or focused), with Share on X (the trader's referral link) and View portfolio /
 * View position. While it shows, the live activity pop-ups wait (`activityHeldUntil`), and the trader's own
 * swap is left out of the live feed (`isOwnRecentTrade`).
 */

export type TradeCardVenue = "polymarket" | "kalshi" | "limitless" | "myriad" | "predictfun";

export interface TradeCardInput {
  side: "buy" | "sell";
  /** USD spent (buy) or received (sell). */
  usd: number;
  /** Swaps: the token. */
  sym?: string;
  /** Swaps: the token contract, used to find a logo when the trade has none. */
  address?: string | null;
  logo?: string | null;
  /** Tokens bought or sold, as a decimal string or number. */
  qty?: string | number;
  /** USD price per token. */
  price?: number | null;
  /** Sells: the average buy price of what was sold. With it, the Sold card offers Share PNL card. */
  buyPrice?: number | null;
  /** Predictions: the market's question and the outcome traded. */
  market?: string;
  outcome?: string;
  venue?: TradeCardVenue;
  /** false: the order is placed and may still be waiting to fill. Default true. */
  filled?: boolean;
  /** Limit order opened, waiting for the target. */
  limit?: boolean;
  /** Limit: formatted target, e.g. "Market cap · $20,000,000 · ETH". */
  target?: string;
  /** Limit: expiry label, e.g. "24h". */
  expiry?: string;
  /** Limit: how many levels opened. */
  levels?: number;
}

export interface TradeCardState extends TradeCardInput {
  id: number;
}

export const TRADE_CARD_MS = 10_000;

let current: TradeCardState | null = null;
let seq = 0;
const listeners = new Set<() => void>();
let heldUntil = 0;
let own: { sym: string; at: number } | null = null;

const emit = () => listeners.forEach((l) => l());

export function showTradeCard(t: TradeCardInput): void {
  if (!(t.usd >= 0) || (!t.sym && !t.market)) return;
  current = { ...t, id: ++seq };
  heldUntil = Date.now() + TRADE_CARD_MS;
  if (t.sym) own = { sym: t.sym.toUpperCase(), at: Date.now() };
  emit();
}

export function closeTradeCard(): void {
  if (!current) return;
  current = null;
  heldUntil = 0;
  emit();
}

export function subscribeTradeCard(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const getTradeCard = (): TradeCardState | null => current;
export const getServerTradeCard = (): TradeCardState | null => null;

/** Live activity waits while a trade card is up (design: RXActivity.hold). */
export const activityHeldUntil = (): number => (current ? Math.max(heldUntil, Date.now() + 1_000) : heldUntil);

/** The trader's own swap a moment ago, so the live feed doesn't show it back to them. */
export function isOwnRecentTrade(sym: string, atIso: string): boolean {
  if (!own || own.sym !== sym.toUpperCase()) return false;
  return Math.abs(new Date(atIso).getTime() - own.at) < 3 * 60_000;
}
