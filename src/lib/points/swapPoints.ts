/**
 * Points for a Buy/Sell, by its USD value (awarded by the 0x confirm).
 * - $100-$499: 250 points
 * - $500-$999: 500 points
 * - $1,000-$9,999: 1,500 points
 * - $10,000+: 10,000 points
 */
export function calculateSwapPoints(amountUSD: number): number {
  if (!Number.isFinite(amountUSD)) return 0;
  if (amountUSD >= 10000) return 10000;
  if (amountUSD >= 1000) return 1500;
  if (amountUSD >= 500) return 500;
  if (amountUSD >= 100) return 250;
  return 0; // No points for swaps under $100
}
