/**
 * Predict.fun MARKET orders: amounts from the order book, as @predictdotfun/sdk `getMarketOrderAmounts` computes them
 * (the SDK needs ethers v6, the app has v5, so this is a bigint port of OrderBuilder 1.3.5). The API checks the signed
 * amounts against the same math (`create_order_market_amounts_mismatch`), so keep it in step with the SDK.
 *
 * - Buy by USDT value with `isMinAmountOut`: maker = the expected cost, taker = shares received at worst (less slippage).
 * - Sell by shares: maker = shares, taker = USDT at the worst level, less slippage.
 * The order expires 5 minutes after it is built (SDK), and whatever doesn't fill is cancelled (dev.predict.fun
 * trading/order-lifecycle), so it never rests on the book.
 * @see https://dev.predict.fun/trading/place-orders
 */

export type PredictFunBookLevel = [number, number];
export type PredictFunBook = { asks: PredictFunBookLevel[]; bids: PredictFunBookLevel[] };

const WEI = BigInt("1000000000000000000");
const ZERO = BigInt(0);
const BPS = BigInt(10000);
/** SDK InvalidQuantityError: a market order is at least 0.01 share. */
const MIN_MARKET_SHARES_WEI = BigInt("10000000000000000");

/** Default slippage for market orders: 2% (100 = 1%). */
export const PREDICT_FUN_MARKET_SLIPPAGE_BPS = 200;
/** SDK FIVE_MINUTES_SECONDS: market orders expire 5 minutes after they are built. */
export const PREDICT_FUN_MARKET_ORDER_TTL_SEC = 300;

/** SDK retainSignificantDigits: truncate to `digits` significant digits. */
export function retainSignificantDigits(num: bigint, digits: number): bigint {
  if (num === ZERO) return ZERO;
  const negative = num < ZERO;
  const abs = negative ? -num : num;
  const excess = abs.toString().length - digits;
  if (excess <= 0) return num;
  const divisor = BigInt(10) ** BigInt(excess);
  const truncated = (abs / divisor) * divisor;
  return negative ? -truncated : truncated;
}

/** ethers `parseEther(String(n))` for book numbers (0–1 prices, share sizes); extra decimals are cut. */
export function predictFunDecimalToWei(n: number): bigint {
  if (!Number.isFinite(n) || n <= 0) return ZERO;
  let s = String(n);
  if (/e/i.test(s)) s = n.toFixed(18);
  const [intPart, fracRaw = ""] = s.split(".");
  const frac = `${fracRaw}${"0".repeat(18)}`.slice(0, 18);
  return BigInt(intPart || "0") * WEI + BigInt(frac || "0");
}

/** A Yes price's No price at the market's precision, so the two add up to exactly 1 (docs: concepts/order-book). */
export function predictFunComplementPrice(price: number, decimalPrecision: number): number {
  const dp = Number.isFinite(decimalPrecision) && decimalPrecision > 0 ? Math.floor(decimalPrecision) : 3;
  const factor = 10 ** dp;
  return (factor - Math.round(price * factor)) / factor;
}

function cleanLevels(levels: unknown): PredictFunBookLevel[] {
  if (!Array.isArray(levels)) return [];
  const out: PredictFunBookLevel[] = [];
  for (const lv of levels) {
    if (!Array.isArray(lv)) continue;
    const p = Number(lv[0]);
    const q = Number(lv[1]);
    if (Number.isFinite(p) && Number.isFinite(q) && p > 0 && p < 1 && q > 0) out.push([p, q]);
  }
  return out;
}

/**
 * The book of the outcome being traded, best level first on each side. The API's book is priced in Yes (indexSet 1);
 * the No book swaps sides at complement prices: No asks from Yes bids, No bids from Yes asks.
 */
export function predictFunBookForOutcome(
  yesBook: { asks?: unknown; bids?: unknown } | null | undefined,
  indexSet: number,
  decimalPrecision: number
): PredictFunBook {
  const asks = cleanLevels(yesBook?.asks);
  const bids = cleanLevels(yesBook?.bids);
  if (Number(indexSet) === 2) {
    return {
      asks: bids.map(([p, q]): PredictFunBookLevel => [predictFunComplementPrice(p, decimalPrecision), q]).sort((a, b) => a[0] - b[0]),
      bids: asks.map(([p, q]): PredictFunBookLevel => [predictFunComplementPrice(p, decimalPrecision), q]).sort((a, b) => b[0] - a[0]),
    };
  }
  return {
    asks: [...asks].sort((a, b) => a[0] - b[0]),
    bids: [...bids].sort((a, b) => b[0] - a[0]),
  };
}

/** SDK processBook: walk the levels until `quantityWei` shares; price sum is Σ price·qty (not divided yet). */
function processBook(depths: PredictFunBookLevel[], quantityWei: bigint) {
  let qtyAcc = ZERO;
  let priceAcc = ZERO;
  let lastPrice = ZERO;
  for (const [price, qty] of depths) {
    const remaining = quantityWei - qtyAcc;
    if (remaining <= ZERO) break;
    const priceWei = predictFunDecimalToWei(price);
    const qtyWei = predictFunDecimalToWei(qty);
    const take = remaining < qtyWei ? remaining : qtyWei;
    qtyAcc += take;
    priceAcc += priceWei * take;
    lastPrice = priceWei;
  }
  return { quantityWei: qtyAcc, priceWei: priceAcc, lastPriceWei: lastPrice };
}

export type PredictFunMarketOrderAmounts = {
  /** Average price per share, wei (the request's `pricePerShare`). */
  pricePerShareWei: string;
  makerAmount: string;
  takerAmount: string;
  /** Shares the order is sized for, wei. */
  sharesWei: string;
  lastPriceWei: string;
  slippageBps: string;
  isMinAmountOut: boolean;
  /** USDT the buy is expected to cost / the sell to return, before slippage. */
  expectedUsd: number;
};

function weiToNumber(wei: bigint): number {
  return Number(wei) / 1e18;
}

function byQuantity(side: "buy" | "sell", quantityWei: bigint, book: PredictFunBook, slippage: bigint): PredictFunMarketOrderAmounts {
  const qty = retainSignificantDigits(quantityWei, 5);
  if (qty < MIN_MARKET_SHARES_WEI) {
    throw new Error(
      side === "buy"
        ? "No one is selling this outcome right now. Try a limit order."
        : "You can sell 0.01 shares or more at a time."
    );
  }
  if (side === "buy") {
    const { priceWei, quantityWei: filled, lastPriceWei } = processBook(book.asks, qty);
    // isMinAmountOut: maker = expected cost (not worst price × shares), so a buyer can spend the whole balance
    const makerAmount = priceWei / WEI;
    const signedShares = lastPriceWei > ZERO ? priceWei / lastPriceWei : ZERO;
    const takerAmount = slippage > ZERO ? (signedShares * (BPS - slippage)) / BPS : signedShares;
    return {
      pricePerShareWei: (filled > ZERO ? priceWei / filled : ZERO).toString(),
      makerAmount: makerAmount.toString(),
      takerAmount: (takerAmount > ZERO ? takerAmount : ZERO).toString(),
      sharesWei: filled.toString(),
      lastPriceWei: lastPriceWei.toString(),
      slippageBps: slippage.toString(),
      isMinAmountOut: true,
      expectedUsd: weiToNumber(makerAmount),
    };
  }
  const { priceWei, quantityWei: filled, lastPriceWei } = processBook(book.bids, qty);
  if (filled <= ZERO || lastPriceWei <= ZERO) throw new Error("No one is buying this outcome right now. Try a limit order.");
  const baseTaker = (lastPriceWei * filled) / WEI;
  const takerAmount = slippage > ZERO ? (baseTaker * (BPS - slippage)) / BPS : baseTaker;
  return {
    pricePerShareWei: (priceWei / filled).toString(),
    makerAmount: filled.toString(),
    takerAmount: (takerAmount > ZERO ? takerAmount : ZERO).toString(),
    sharesWei: filled.toString(),
    lastPriceWei: lastPriceWei.toString(),
    slippageBps: slippage.toString(),
    isMinAmountOut: false,
    expectedUsd: weiToNumber(priceWei / WEI),
  };
}

/** USD typed in the ticket → wei (cent-level input; micro-dollar precision is plenty). */
export function predictFunUsdToWei(usd: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0) return ZERO;
  return BigInt(Math.round(usd * 1e6)) * BigInt(1e12);
}

/**
 * Amounts for a market buy of `valueUsd` USDT or a market sell of `shares`, on `book` (the traded outcome's book,
 * see `predictFunBookForOutcome`).
 */
export function buildPredictFunMarketOrderAmounts(args: {
  side: "buy" | "sell";
  book: PredictFunBook;
  valueUsd?: number;
  shares?: number;
  slippageBps?: number;
}): PredictFunMarketOrderAmounts {
  const slippage = BigInt(Math.max(0, Math.min(10000, Math.round(args.slippageBps ?? PREDICT_FUN_MARKET_SLIPPAGE_BPS))));
  if (args.side === "sell") {
    const sharesWei = predictFunDecimalToWei(Number(args.shares ?? 0));
    if (sharesWei <= ZERO) throw new Error("Enter how many shares to sell.");
    return byQuantity("sell", sharesWei, args.book, slippage);
  }

  const valueWei = predictFunUsdToWei(Number(args.valueUsd ?? 0));
  if (valueWei < WEI) throw new Error("The minimum buy is 1 USDT. Enter a larger amount.");
  // SDK getMarketOrderAmountsByValue: how many shares the value buys, walking the asks
  let shares = ZERO;
  let spent = ZERO;
  for (const [price, qty] of args.book.asks) {
    const remaining = valueWei - spent;
    if (remaining <= ZERO) break;
    const priceWei = predictFunDecimalToWei(price);
    const qtyWei = predictFunDecimalToWei(qty);
    const tierTotal = (priceWei * qtyWei) / WEI;
    if (tierTotal <= remaining) {
      shares += qtyWei;
      spent += tierTotal;
    } else {
      const part = priceWei > ZERO ? (remaining * WEI) / priceWei : ZERO;
      shares += part;
      spent += (priceWei * part) / WEI;
    }
  }
  const amounts = byQuantity("buy", retainSignificantDigits(shares, 5), args.book, slippage);
  // rounding the share count down can leave a $1.00 buy just under the 1 USDT minimum, which the API rejects
  if (BigInt(amounts.makerAmount) < WEI) {
    throw new Error("Market buys need a little over 1 USDT here. Try 1.05 USDT or more.");
  }
  return amounts;
}
