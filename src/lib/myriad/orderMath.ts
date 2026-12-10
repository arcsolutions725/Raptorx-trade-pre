/**
 * Order-book amount math (pure). Myriad docs (builders/myriad-api-reference, POST /orders; trading/order-book "Fees"):
 * - a buy needs collateral for `notional + fee`, notional = amount × price / 1e18, else 400 "insufficient balance";
 * - the taker fee rate depends on the price: the market's `fees.taker_fee_bps_array[cents - 1]`
 *   (100 buckets, peak at 50¢, live markets peak at 180 bps), or `peak × min(c, 100 − c) / 50`.
 */

const TEN = BigInt(10);
const WAD = TEN ** BigInt(18);
const BPS = BigInt(10_000);

/** Used when a market's fee table is missing. Above the live peak (180 bps) so a buy never comes up short. */
export const MYRIAD_DEFAULT_PEAK_TAKER_FEE_BPS = 200;

/** Taker fee (bps) at a whole-cent price 1–99. */
export function myriadTakerFeeBps(
  cents: number,
  takerFeeBpsArray?: unknown,
  peakBps: number = MYRIAD_DEFAULT_PEAK_TAKER_FEE_BPS,
): number {
  const c = Math.round(cents);
  if (!Number.isFinite(c) || c < 1 || c > 99) return 0;
  if (Array.isArray(takerFeeBpsArray) && takerFeeBpsArray.length >= 99) {
    const v = Number(takerFeeBpsArray[c - 1]);
    if (Number.isFinite(v) && v >= 0 && v <= 10_000) return Math.ceil(v);
  }
  return Math.ceil((peakBps * Math.min(c, 100 - c)) / 50);
}

/**
 * Buy size in share wei so that `notional + fee` fits in `usd` of an 18-decimal collateral (USD1 / BSC USDT):
 * floor(usd × 1e18 × 1e18 × 10000 / (price × (10000 + feeBps))). "0" when nothing fits.
 */
export function myriadBuyAmountWeiForBudget(priceWei: string, usd: number, feeBps: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "0";
  if (!/^\d+$/.test(priceWei)) return "0";
  const p = BigInt(priceWei);
  if (p <= BigInt(0)) return "0";
  const f = BigInt(Math.max(0, Math.ceil(Number.isFinite(feeBps) ? feeBps : 0)));
  // micro-dollars → wei: × 1e12
  const budgetWei = BigInt(Math.floor(usd * 1_000_000)) * TEN ** BigInt(12);
  if (budgetWei <= BigInt(0)) return "0";
  return ((budgetWei * WAD * BPS) / (p * (BPS + f))).toString();
}

/** Collateral wei a buy of `amountWei` at `priceWei` needs, fee included (what Myriad checks before accepting it). */
export function myriadBuyCostWei(amountWei: string, priceWei: string, feeBps: number): bigint {
  const notional = (BigInt(amountWei) * BigInt(priceWei)) / WAD;
  const fee = (notional * BigInt(Math.max(0, Math.ceil(feeBps)))) / BPS;
  return notional + fee;
}

/** A sell can't ask for more shares than the wallet holds on-chain (the portfolio API rounds). */
export function myriadClampSellAmountWei(requestedWei: string, balanceWei: bigint): string {
  if (!/^\d+$/.test(requestedWei)) return "0";
  const r = BigInt(requestedWei);
  if (balanceWei <= BigInt(0) || r <= BigInt(0)) return "0";
  return (r > balanceWei ? balanceWei : r).toString();
}

/** "Max" in the sell box: rounded DOWN to 2 decimals so it never exceeds what is held. */
export function myriadMaxSellInput(available: number): string {
  if (!Number.isFinite(available) || available <= 0) return "";
  const floored = Math.floor(available * 100 + 1e-9) / 100;
  return floored > 0 ? String(floored) : "";
}
