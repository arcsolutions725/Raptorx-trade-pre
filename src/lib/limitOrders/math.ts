/**
 * Limit-order price and size math. Amounts stay in integer base units.
 * A chart touching the target only makes an order eligible; the signed
 * minimum output is what a fill must still meet.
 */

export type LimitSide = "buy" | "sell";
export type LimitMode = "price" | "cap";
export type LimitQuoteSymbol = "USDC" | "WETH";

const SCALE = 18;

export function parseCapInput(raw: string): number | null {
  const text = raw.trim().replace(/,/g, "").toUpperCase();
  const match = /^(\d+(?:\.\d+)?)([KMB])?$/.exec(text);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return null;
  const mul = match[2] === "K" ? 1_000 : match[2] === "M" ? 1_000_000 : match[2] === "B" ? 1_000_000_000 : 1;
  const value = base * mul;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parsePositiveDecimal(raw: string): string | null {
  const text = raw.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  if (Number(text) <= 0) return null;
  return text;
}

/** Decimal string to a fixed 18-decimal integer. */
export function toScaled(value: string | number): bigint {
  const text = typeof value === "number" ? trimDecimal(value) : value;
  const [whole, frac = ""] = text.split(".");
  const fracPadded = (frac + "0".repeat(SCALE)).slice(0, SCALE);
  return BigInt(whole || "0") * BigInt(10) ** BigInt(SCALE) + BigInt(fracPadded || "0");
}

export function fromScaled(value: bigint): string {
  const neg = value < BigInt(0);
  const abs = neg ? -value : value;
  const whole = abs / BigInt(10) ** BigInt(SCALE);
  const frac = (abs % BigInt(10) ** BigInt(SCALE)).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toString()}${frac ? `.${frac}` : ""}`;
}

function trimDecimal(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return value.toFixed(SCALE).replace(/\.?0+$/, "");
}

/** Implied token price in the quote asset: capUsd / (supply * quoteUsd). */
export function impliedPrice(capUsd: number, supply: number, quoteUsd: number): string | null {
  if (!(capUsd > 0) || !(supply > 0) || !(quoteUsd > 0)) return null;
  const price = capUsd / (supply * quoteUsd);
  if (!Number.isFinite(price) || price <= 0) return null;
  return trimDecimal(price);
}

/**
 * Buys use the lower of the live implied price and the signed ceiling.
 * Sells use the higher of the live implied price and the signed floor.
 * A signed limit is never loosened.
 */
export function effectiveLimit(side: LimitSide, signed: string, liveImplied: string | null): string {
  if (!liveImplied) return signed;
  const a = toScaled(signed);
  const b = toScaled(liveImplied);
  if (side === "buy") return fromScaled(a < b ? a : b);
  return fromScaled(a > b ? a : b);
}

export function priceEligible(side: LimitSide, price: string, limit: string): boolean {
  const p = toScaled(price);
  const l = toScaled(limit);
  return side === "buy" ? p <= l : p >= l;
}

export function capEligible(side: LimitSide, capUsd: number, targetCap: number): boolean {
  return side === "buy" ? capUsd <= targetCap : capUsd >= targetCap;
}

/**
 * ceil(input * minOutPerInput * 10^outDecimals / 10^inDecimals).
 * Buy: minOutPerInput = 1 / ceiling. Sell: minOutPerInput = floor.
 */
export function minOutputRaw(
  inputRaw: bigint,
  inputDecimals: number,
  outputDecimals: number,
  limitPrice: string,
  side: LimitSide,
): bigint {
  if (inputRaw <= BigInt(0)) return BigInt(0);
  const price = toScaled(limitPrice);
  if (price <= BigInt(0)) return BigInt(0);
  const inScale = BigInt(10) ** BigInt(inputDecimals);
  const outScale = BigInt(10) ** BigInt(outputDecimals);
  // human out = human in / price for a buy, human in * price for a sell
  const numerator =
    side === "buy"
      ? inputRaw * outScale * BigInt(10) ** BigInt(SCALE)
      : inputRaw * price * outScale;
  const denominator = side === "buy" ? price * inScale : inScale * BigInt(10) ** BigInt(SCALE);
  return (numerator + denominator - BigInt(1)) / denominator;
}

export function expiryMs(choice: "1h" | "24h" | "7d" | "30d"): number {
  if (choice === "1h") return 60 * 60 * 1000;
  if (choice === "24h") return 24 * 60 * 60 * 1000;
  if (choice === "7d") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}
