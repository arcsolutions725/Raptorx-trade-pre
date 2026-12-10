import { BigNumber, constants, utils } from "ethers";
import {
  predictFunPriceFraction,
  predictFunPricePerShareWei,
} from "@/lib/predictfun/orderEip712";

/** Predict.fun's minimum buy: "A buy is worth at least 1 USDT" (dev.predict.fun/trading/place-orders). */
export const PREDICT_FUN_MIN_ORDER_USD = 1;

const MIN_SHARES_WEI = BigNumber.from("10000000000000000"); // 0.01 shares
/** "A limit sell is at least 1 share" (same page). */
const MIN_SELL_SHARES_WEI = constants.WeiPerEther;
const MIN_ORDER_WEI = utils.parseUnits(
  PREDICT_FUN_MIN_ORDER_USD.toFixed(2),
  18
);

/** A market's `decimalPrecision` as 2 or 3 (anything else falls back to 2, valid on every market). */
export function predictFunPriceDecimals(decimalPrecision: unknown): 2 | 3 {
  return Number(decimalPrecision) === 3 ? 3 : 2;
}

/**
 * A limit price typed in cents ("47", or "47.5" on a 0.001-step market) as a 0–1 price, or null when it is outside
 * 0–100¢ or finer than the market's step ("create_order_price_precision_too_high").
 */
export function predictFunLimitPrice01FromCents(input: string, decimalPrecision: unknown): number | null {
  const t = String(input ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const cents = Number(t);
  if (!Number.isFinite(cents) || cents <= 0 || cents >= 100) return null;
  const dp = predictFunPriceDecimals(decimalPrecision);
  const denom = 10 ** dp;
  const ticks = Math.round((cents / 100) * denom);
  if (Math.abs((cents / 100) * denom - ticks) > 1e-6) return null;
  if (ticks <= 0 || ticks >= denom) return null;
  return ticks / denom;
}

/** `retainSignificantDigitsWei`, rounded up instead of down (topping a buy up to the minimum must not land under it). */
function retainSignificantDigitsWeiUp(value: BigNumber, significantDigits: number): BigNumber {
  const down = retainSignificantDigitsWei(value, significantDigits);
  if (down.eq(value) || value.lte(0)) return down;
  const excess = value.toString().length - significantDigits;
  return down.add(BigNumber.from(10).pow(Math.max(0, excess)));
}

/** Mirrors @predictdotfun/sdk retainSignificantDigits (bigint). */
function retainSignificantDigitsWei(value: BigNumber, significantDigits: number): BigNumber {
  if (value.isZero()) return value;
  const negative = value.lt(0);
  const abs = negative ? value.mul(-1) : value;
  const s = abs.toString();
  const excess = s.length - significantDigits;
  if (excess <= 0) return value;
  const divisor = BigNumber.from(10).pow(excess);
  const truncated = abs.div(divisor).mul(divisor);
  return negative ? truncated.mul(-1) : truncated;
}

function assertBuyAmountsMatchPrice(
  makerAmount: BigNumber,
  takerAmount: BigNumber,
  priceWei: BigNumber
): void {
  if (!makerAmount.mul(constants.WeiPerEther).eq(takerAmount.mul(priceWei))) {
    throw new Error("Maker/Taker Limit amounts do not match order price");
  }
}

function assertSellAmountsMatchPrice(
  makerAmount: BigNumber,
  takerAmount: BigNumber,
  priceWei: BigNumber
): void {
  if (!takerAmount.mul(constants.WeiPerEther).eq(makerAmount.mul(priceWei))) {
    throw new Error("Maker/Taker Limit amounts do not match order price");
  }
}

/**
 * Limit order maker/taker amounts in 18-decimal wei.
 * Matches @predictdotfun/sdk getLimitOrderAmounts:
 *   BUY:  maker = (price * qty) / 1e18, taker = qty
 *   SELL: maker = qty, taker = (price * qty) / 1e18
 */
export function buildPredictFunLimitOrderAmounts(args: {
  side: "buy" | "sell";
  price01: number;
  /** USDT to spend (buy only). */
  usdAmount?: number;
  /** Outcome shares to sell (sell only). */
  quantityShares?: number;
  /** The market's `decimalPrecision` (2 = 0.01 steps, 3 = 0.001). Default 2, which every market accepts. */
  decimalPrecision?: number;
}): {
  makerAmount: string;
  takerAmount: string;
  pricePerShareWei: string;
  priceRounded: number;
  orderValueUsd: number;
} {
  const dp = predictFunPriceDecimals(args.decimalPrecision);
  const { priceNum, priceRounded } =
    dp === 2
      ? predictFunPriceFraction(args.price01)
      : (() => {
          const denom = 10 ** dp;
          const num = Math.max(1, Math.min(denom - 1, Math.round(Number(args.price01) * denom)));
          return { priceNum: num, priceRounded: num / denom };
        })();
  const priceWei = retainSignificantDigitsWei(
    dp === 2
      ? BigNumber.from(predictFunPricePerShareWei(priceNum))
      : BigNumber.from(priceNum).mul(BigNumber.from(10).pow(18 - dp)),
    3
  );

  if (args.side === "buy") {
    const usd = Number(args.usdAmount ?? 0);
    if (!Number.isFinite(usd) || usd <= 0) {
      throw new Error("Enter a valid USD amount.");
    }
    if (usd < PREDICT_FUN_MIN_ORDER_USD - 1e-9) {
      throw new Error(
        `Order must have a value of at least ${PREDICT_FUN_MIN_ORDER_USD} USD`
      );
    }

    const usdWeiTarget = utils.parseUnits(usd.toFixed(2), 18);

    // Shares from budget (floor), then maker from SDK formula so ratio is exact.
    let takerAmount = retainSignificantDigitsWei(
      usdWeiTarget.mul(constants.WeiPerEther).div(priceWei),
      5
    );

    let makerAmount = priceWei.mul(takerAmount).div(constants.WeiPerEther);

    if (makerAmount.lt(MIN_ORDER_WEI)) {
      // Ceil share count so notional meets minimum while preserving exact ratio (rounded up: truncating here
      // gave e.g. $0.999999 at a price of 0.37, which the API rejects).
      takerAmount = retainSignificantDigitsWeiUp(
        MIN_ORDER_WEI.mul(constants.WeiPerEther)
          .add(priceWei.sub(1))
          .div(priceWei),
        5
      );
      makerAmount = priceWei.mul(takerAmount).div(constants.WeiPerEther);
    }

    if (takerAmount.lt(MIN_SHARES_WEI) || makerAmount.lt(MIN_ORDER_WEI)) {
      throw new Error(
        `Order must have a value of at least ${PREDICT_FUN_MIN_ORDER_USD} USD`
      );
    }

    assertBuyAmountsMatchPrice(makerAmount, takerAmount, priceWei);

    const orderValueUsd = Number(utils.formatUnits(makerAmount, 18));

    return {
      makerAmount: makerAmount.toString(),
      takerAmount: takerAmount.toString(),
      pricePerShareWei: priceWei.toString(),
      priceRounded,
      orderValueUsd,
    };
  }

  const shares = Number(args.quantityShares ?? 0);
  if (!Number.isFinite(shares) || shares <= 0) {
    throw new Error("Enter a valid share amount.");
  }

  const makerAmount = retainSignificantDigitsWei(
    utils.parseUnits(shares.toFixed(5).replace(/\.?0+$/, "") || "0", 18),
    5
  );

  if (makerAmount.lt(MIN_SELL_SHARES_WEI)) {
    throw new Error("You can sell 1 share or more at a time.");
  }

  const takerAmount = priceWei.mul(makerAmount).div(constants.WeiPerEther);

  assertSellAmountsMatchPrice(makerAmount, takerAmount, priceWei);

  return {
    makerAmount: makerAmount.toString(),
    takerAmount: takerAmount.toString(),
    pricePerShareWei: priceWei.toString(),
    priceRounded,
    orderValueUsd: Number(utils.formatUnits(takerAmount, 18)),
  };
}
