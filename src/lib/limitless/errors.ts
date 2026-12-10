/**
 * Limitless API errors -> short text we can show. Pure.
 *
 * Validation failures carry `message` as an array of { field, message }; business failures a string; a wrong
 * signed fee `{ code: "FEE_RATE_MISMATCH", expectedFeeRateBps }`; maintenance `425` with a trading-mode `code`.
 */
export interface LimitlessUpstreamError {
  message: string;
  /** FEE_RATE_MISMATCH, TRADING_PAUSED, or null. */
  code: "FEE_RATE_MISMATCH" | "TRADING_PAUSED" | null;
  expectedFeeRateBps?: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function rawMessage(body: any): string {
  if (!body || typeof body !== "object") return "";
  const m = body.message;
  if (typeof m === "string") return m;
  if (Array.isArray(m)) {
    const first = m.find((x: any) => typeof x?.message === "string" || typeof x === "string");
    return typeof first === "string" ? first : first?.message ?? "";
  }
  if (typeof body.error === "string") return body.error;
  return "";
}

const FRIENDLY: [RegExp, string][] = [
  [/allowance for the order fee/i, "USDC isn't approved for the trading fee yet. Try again."],
  [/insufficient (collateral )?allowance|allowance/i, "Your wallet hasn't approved this trade yet. Try again."],
  [/insufficient (collateral|balance|funds)|not enough|exceeds balance/i, "Not enough USDC or shares for this order (keep a little extra for the fee)."],
  [/already been resolved|market (is )?(resolved|closed|expired|unavailable)|not (tradable|tradeable)/i, "This market is closed."],
  [/embedded address for smart wallet/i, "Your Limitless account trades with a smart wallet. Switch it to your own wallet on limitless.exchange, then try again."],
  [/signer does not match|maker does not match|profile id does not match/i, "This wallet doesn't match its Limitless account. Try again."],
  [/tick|step|precision|multiple of/i, "This size or price isn't allowed. Change it a little and try again."],
  [/no (matching )?liquidity|could not be (fully )?filled|not (be )?filled|fill[- ]or[- ]kill/i, "Not enough offers on the book to fill this order now."],
];

/** Plain text for a failed Limitless call (status + its JSON body or text). */
export function parseLimitlessError(status: number, body: any): LimitlessUpstreamError {
  const obj = typeof body === "string" ? safeJson(body) ?? { message: body } : body;
  if (obj?.code === "FEE_RATE_MISMATCH") {
    const rate = Number(obj.expectedFeeRateBps);
    return {
      code: "FEE_RATE_MISMATCH",
      message: "The fee rate changed. Sign again to place the order.",
      ...(Number.isInteger(rate) && rate >= 0 ? { expectedFeeRateBps: rate } : {}),
    };
  }
  if (status === 425) {
    // a trading-mode `code` = maintenance; otherwise the receive window (sign a fresh order)
    return typeof obj?.code === "string"
      ? { code: "TRADING_PAUSED", message: "Limitless trading is paused for maintenance. Try again soon." }
      : { code: null, message: "The order took too long to reach Limitless. Try again." };
  }
  const text = rawMessage(obj).trim();
  for (const [re, friendly] of FRIENDLY) if (re.test(text)) return { code: null, message: friendly };
  if (status === 429) return { code: null, message: "Limitless is busy. Wait a moment and try again." };
  if (status >= 500) return { code: null, message: "Limitless isn't responding. Try again in a moment." };
  // Anything else: Limitless's own words, kept short (they are about the order, never about our credentials).
  const clean = text.replace(/\s+/g, " ").slice(0, 160);
  return { code: null, message: clean ? `Limitless: ${clean}` : "Limitless rejected the order." };
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
