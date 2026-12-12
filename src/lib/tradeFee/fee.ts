/**
 * RaptorX's fee on prediction-market trades placed through Limitless, Myriad and Predict.fun: a share of what fills,
 * sent from the trader's wallet to NEXT_PUBLIC_PREDICTION_FEE_RECIPIENT right after the trade (lib/tradeFee/pay).
 * None of those venues has a field for a site's own fee. Polymarket has one (the builder fee, set on polymarket.com
 * → Settings → Builders), so Polymarket orders are not charged here.
 *
 * Buys: the fee comes out of the amount typed, so order + fee = that amount and "Max" still fits the balance.
 * Sells: the fee comes out of what the sale brings in.
 *
 * Pure: no wallet, no network (tested in fee.test.mjs).
 */

export const TRADE_FEE_DEFAULT_BPS = 100;
export const TRADE_FEE_MAX_BPS = 300;

export type TradeFeeConfig = { bps: number; recipient: `0x${string}` };

export function parseTradeFeeRecipient(raw: string | null | undefined): `0x${string}` | null {
  const v = raw?.trim() ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(v) || /^0x0{40}$/i.test(v)) return null;
  return v as `0x${string}`;
}

/** Basis points (100 = 1%). Unset: 1%. Above 3%: capped at 3%. Not a whole number: 1%. */
export function parseTradeFeeBps(raw: string | null | undefined): number {
  const v = raw?.trim() ?? "";
  if (v === "") return TRADE_FEE_DEFAULT_BPS;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) return TRADE_FEE_DEFAULT_BPS;
  return Math.min(n, TRADE_FEE_MAX_BPS);
}

/** The fee settings, or null when no fee is charged (no recipient address set, or a rate of 0). */
export function tradeFeeConfig(
  env: { recipient?: string; bps?: string } = {
    // written out in full: Next.js only inlines NEXT_PUBLIC_ variables it can see in the source
    recipient: process.env.NEXT_PUBLIC_PREDICTION_FEE_RECIPIENT,
    bps: process.env.NEXT_PUBLIC_PREDICTION_FEE_BPS,
  },
): TradeFeeConfig | null {
  const recipient = parseTradeFeeRecipient(env.recipient);
  const bps = parseTradeFeeBps(env.bps);
  return recipient && bps > 0 ? { bps, recipient } : null;
}

/** "1%", "0.5%" */
export function formatFeeBps(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** The fee on `notionalUnits` (raw token units), rounded down. */
export function tradeFeeUnits(notionalUnits: bigint, bps: number): bigint {
  if (notionalUnits <= BigInt(0) || bps <= 0) return BigInt(0);
  return (notionalUnits * BigInt(bps)) / BigInt(10_000);
}

/** What goes into a buy order when `budgetUsd` must cover the order and its fee (to 6 decimals, rounded down). */
export function buyOrderBudget(budgetUsd: number, bps: number): number {
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) return 0;
  if (bps <= 0) return budgetUsd;
  return Math.floor(((budgetUsd * 10_000) / (10_000 + bps)) * 1e6) / 1e6;
}

/** The smallest amount (whole cents, rounded up) whose order part still reaches `minOrderUsd`. */
export function minBuyBudget(minOrderUsd: number, bps: number): number {
  if (bps <= 0) return minOrderUsd;
  return Math.ceil(((minOrderUsd * (10_000 + bps)) / 10_000) * 100 - 1e-9) / 100;
}

/** USD (a stablecoin amount) to raw token units, rounded down to 6 decimals first. */
export function usdToUnits(usd: number, decimals: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0) return BigInt(0);
  const micro = BigInt(Math.floor(usd * 1e6));
  return decimals >= 6 ? micro * BigInt(10) ** BigInt(decimals - 6) : micro / BigInt(10) ** BigInt(6 - decimals);
}

export function unitsToUsd(units: bigint, decimals: number): number {
  return Number(units) / 10 ** decimals;
}
