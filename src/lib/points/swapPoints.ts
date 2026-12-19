/**
 * Points for a Buy/Sell (awarded once, by the swap confirm).
 *
 * - Trade points: 2 per $1 traded (from $1; at most 20,000 per trade). Every trade pays the RaptorX fee,
 *   so trading back and forth to farm points costs more than it earns.
 * - Profit bonus (sells only): 10 per $1 of realized profit on tokens bought on RaptorX, when the sale made
 *   at least $1 and a 2% return (at most 50,000 per trade). Profit can't be farmed: wash trades only lose
 *   the fee. A losing sale still earns its trade points; nothing is taken away.
 */
export const SWAP_POINTS_PER_USD = 2;
export const SWAP_POINTS_MAX = 20_000;
export const PROFIT_POINTS_PER_USD = 10;
export const PROFIT_POINTS_MAX = 50_000;
export const PROFIT_MIN_USD = 1;
export const PROFIT_MIN_RETURN_PCT = 2;

/** Trade points for a Buy/Sell of this USD value. */
export function calculateSwapPoints(amountUSD: number): number {
  if (!Number.isFinite(amountUSD) || amountUSD < 1) return 0;
  return Math.min(SWAP_POINTS_MAX, Math.floor(amountUSD * SWAP_POINTS_PER_USD));
}

/** Profit bonus for a sale: its realized profit and the cost of the tokens sold. */
export function calculateProfitBonus(realizedPnlUsd: number, costOfSoldUsd: number): number {
  if (!Number.isFinite(realizedPnlUsd) || !Number.isFinite(costOfSoldUsd) || costOfSoldUsd <= 0) return 0;
  if (realizedPnlUsd < PROFIT_MIN_USD) return 0;
  if ((realizedPnlUsd / costOfSoldUsd) * 100 < PROFIT_MIN_RETURN_PCT) return 0;
  return Math.min(PROFIT_POINTS_MAX, Math.floor(realizedPnlUsd * PROFIT_POINTS_PER_USD));
}
