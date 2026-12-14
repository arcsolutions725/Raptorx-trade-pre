/**
 * The any-coin deposit fee: a flat $2 plus 0.1% of what is converted (owner,
 * 2026-12-14). Relay takes it inside the conversion as an app fee in basis
 * points of the input, so the flat part is turned into bps for each quote.
 */

export const CONVERT_FLAT_FEE_USD = 2;
/** 0.1% */
export const CONVERT_FEE_BPS = 10;
/** Below this the $2 is too large a share: such coins are left where they are. */
export const CONVERT_MIN_USD = 10;
/**
 * The minimum as checked: 5% under the stated one, so "10 USDT" (priced at $9.99 by Relay, or a little
 * differently by Alchemy than by Relay) still converts.
 */
export const CONVERT_MIN_ACCEPT_USD = CONVERT_MIN_USD * 0.95;

/** "$2 + 0.1%" */
export const CONVERT_FEE_LABEL = `$${CONVERT_FLAT_FEE_USD} + ${CONVERT_FEE_BPS / 100}%`;

export interface ConvertFee {
  /** What RaptorX takes, in USD. */
  feeUsd: number;
  /** The same as Relay's app fee: basis points of the input, at most 2 decimals, rounded up. */
  bps: string;
}

/** The fee on converting `usdIn` dollars. Throws below the minimum. */
export function convertFee(usdIn: number): ConvertFee {
  if (!Number.isFinite(usdIn) || usdIn < CONVERT_MIN_ACCEPT_USD) {
    throw new RangeError(`below the $${CONVERT_MIN_USD} minimum`);
  }
  const feeUsd = CONVERT_FLAT_FEE_USD + (usdIn * CONVERT_FEE_BPS) / 10_000;
  // hundredths of a bp, rounded up; the epsilon keeps 2010.0000000001 at 2010
  const centiBps = Math.ceil((feeUsd / usdIn) * 1_000_000 - 1e-6);
  const bps = (centiBps / 100).toFixed(2).replace(/\.?0+$/, "");
  return { feeUsd: Math.round(feeUsd * 100) / 100, bps };
}
