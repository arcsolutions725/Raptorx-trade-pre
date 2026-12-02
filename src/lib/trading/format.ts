/** Number formatting shared by trading responses. Pure. */
import { formatUnits } from "viem";

/** A positive number as a plain decimal string with 6 significant digits (never exponent notation). */
export function sig6(x: number): string {
  if (!Number.isFinite(x) || x <= 0) return "0";
  const decimals = Math.min(100, Math.max(0, 5 - Math.floor(Math.log10(x))));
  const s = x.toFixed(decimals);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Base units -> whole tokens as a JS number (display precision). */
export function units(raw: bigint, decimals: number): number {
  return Number(formatUnits(raw, decimals));
}

/** USD value of a raw amount, or null without a price. */
export function usdValue(raw: bigint, decimals: number, priceUsd: number | null): number | null {
  return priceUsd == null ? null : units(raw, decimals) * priceUsd;
}
