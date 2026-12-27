/**
 * Limit-order price and size math. Amounts stay in integer base units.
 * A chart touching the target only makes an order eligible; the signed
 * minimum output is what a fill must still meet.
 */

export type LimitSide = "buy" | "sell";
export type LimitMode = "price" | "cap";
export type LimitQuoteSymbol = "USDC" | "WETH" | "ETH";
export type CapUnit = "M" | "B";

export function parseLimitQuote(raw: string | null | undefined): LimitQuoteSymbol {
  if (raw === "WETH" || raw === "ETH") return raw;
  return "USDC";
}

export function quoteDecimals(quote: LimitQuoteSymbol | string): number {
  return quote === "USDC" ? 6 : 18;
}

export function isNativeQuote(quote: LimitQuoteSymbol | string): boolean {
  return quote === "ETH";
}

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

/** Ticket cap entry: 50 with Million means $50,000,000. */
export function capFromUnit(raw: string, unit: CapUnit): number | null {
  const base = parsePositiveDecimal(raw);
  if (!base) return null;
  const value = Number(base) * (unit === "B" ? 1_000_000_000 : 1_000_000);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function capTicketValue(capUsd: number): { amount: string; unit: CapUnit } {
  if (!(capUsd > 0) || !Number.isFinite(capUsd)) return { amount: "", unit: "M" };
  if (capUsd >= 1_000_000_000) {
    const amount = capUsd / 1_000_000_000;
    return { amount: trimDecimal(amount), unit: "B" };
  }
  const amount = capUsd / 1_000_000;
  return { amount: trimDecimal(amount), unit: "M" };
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

function asPositiveDecimal(value: string | number): string | null {
  if (typeof value === "string") return parsePositiveDecimal(value);
  if (!(value > 0) || !Number.isFinite(value)) return null;
  return trimDecimal(value);
}

/** Convert a USDC/USD token price into the selected quote asset. */
export function quotePriceFromUsd(usdPrice: string | number, quoteUsd: string | number): string | null {
  const usd = asPositiveDecimal(usdPrice);
  const quote = asPositiveDecimal(quoteUsd);
  if (!usd || !quote) return null;
  const scaled = (toScaled(usd) * BigInt(10) ** BigInt(SCALE)) / toScaled(quote);
  if (scaled <= BigInt(0)) return null;
  return fromScaled(scaled);
}

/** Round a token price for ticket and order-list display. */
export function formatDisplayPrice(raw: string | number): string {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return String(raw);
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(6).replace(/\.?0+$/, "");
  const digits = Math.min(12, Math.max(4, Math.ceil(-Math.log10(n)) + 4));
  return n.toFixed(digits).replace(/\.?0+$/, "");
}

/** Convert a quote-asset token price back into USDC/USD. */
export function usdPriceFromQuote(quotePrice: string | number, quoteUsd: string | number): string | null {
  const price = asPositiveDecimal(quotePrice);
  const quote = asPositiveDecimal(quoteUsd);
  if (!price || !quote) return null;
  const scaled = (toScaled(price) * toScaled(quote)) / (BigInt(10) ** BigInt(SCALE));
  if (scaled <= BigInt(0)) return null;
  return fromScaled(scaled);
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
