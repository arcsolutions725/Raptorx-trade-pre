/**
 * Points for a Buy/Sell (awarded once, by the swap confirm).
 *
 * - Trade points: a fixed amount per buy or sell transaction, by its USD value (see SWAP_POINT_TIERS;
 *   under $50 earns nothing). Each transaction counts on its own, never a running total. Every trade
 *   pays the RaptorX fee, so trading back and forth to farm points costs more than it earns.
 * - Profit bonus (sells only): double points, i.e. the tier's points again, when the sale realized at least
 *   a 10% return on tokens bought on RaptorX. Profit can't be farmed: wash trades only lose the fee. A losing
 *   sale still earns its trade points; nothing is taken away.
 */

/** [minimum USD value, points], highest first. A value on a boundary gets the higher tier. */
export const SWAP_POINT_TIERS: ReadonlyArray<readonly [number, number]> = [
  [50_000, 100_000],
  [20_000, 60_000],
  [10_000, 30_000],
  [5_000, 10_000],
  [3_000, 2_000],
  [1_000, 500],
  [600, 100],
  [300, 24],
  [100, 12],
  [50, 4],
];
export const SWAP_POINTS_MIN_USD = 50;
export const PROFIT_MIN_RETURN_PCT = 10;

/** Trade points for one Buy/Sell transaction of this USD value. */
export function calculateSwapPoints(amountUSD: number): number {
  if (!Number.isFinite(amountUSD)) return 0;
  for (const [min, points] of SWAP_POINT_TIERS) if (amountUSD >= min) return points;
  return 0;
}

/** Profit bonus for a sale: its trade points again when its realized profit is at least a 10% return on the cost of the tokens sold. */
export function calculateProfitBonus(tradePoints: number, realizedPnlUsd: number, costOfSoldUsd: number): number {
  if (!(tradePoints > 0) || !Number.isFinite(realizedPnlUsd) || !Number.isFinite(costOfSoldUsd) || costOfSoldUsd <= 0) return 0;
  return realizedPnlUsd * 100 >= PROFIT_MIN_RETURN_PCT * costOfSoldUsd ? tradePoints : 0;
}
