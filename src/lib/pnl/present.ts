/**
 * Turns PnL engine results into the API contract's shapes, with the display
 * rounding every PnL response uses. Pure; shared by the routes and by the
 * sample-data generator, so sample data matches real responses.
 */
import { formatUnits } from "viem";
import type { PnlTotals, Position, TokenAmount, TokenInfo } from "../contracts/trading";
import type { PositionState, PositionValuation } from "./averageCost";

/** USD amounts: cents. */
export function roundUsd(x: number): number {
  return Math.round(x * 100) / 100;
}

/** Percentages: two decimals (42.57 = +42.57%). */
export function roundPct(x: number): number {
  return Math.round(x * 100) / 100;
}

/** Prices: 6 significant digits, so tiny memecoin prices keep their digits. */
export function roundPrice(x: number): number {
  return Number(x.toPrecision(6));
}

function maybe(x: number | null, round: (v: number) => number): number | null {
  return x == null ? null : round(x);
}

export function tokenAmount(raw: bigint, decimals: number): TokenAmount {
  return { raw: raw.toString(), decimals, amount: formatUnits(raw, decimals) };
}

export function presentPosition(
  token: TokenInfo,
  state: PositionState,
  valuation: PositionValuation,
  currentPriceUsd: number | null,
): Position {
  if (!state.firstTradeAt || !state.lastTradeAt) {
    throw new Error("presentPosition: position has no trades");
  }
  return {
    token,
    status: valuation.status,
    holding: tokenAmount(valuation.holdingRaw, token.decimals),
    avgEntryPriceUsd: maybe(valuation.avgEntryPriceUsd, roundPrice),
    currentPriceUsd: maybe(currentPriceUsd, roundPrice),
    costBasisUsd: roundUsd(valuation.costBasisUsd),
    currentValueUsd: maybe(valuation.currentValueUsd, roundUsd),
    investedUsd: roundUsd(valuation.investedUsd),
    realizedPnlUsd: roundUsd(state.realizedPnlUsd),
    unrealizedPnlUsd: maybe(valuation.unrealizedPnlUsd, roundUsd),
    totalPnlUsd: maybe(valuation.totalPnlUsd, roundUsd),
    totalPnlPct: maybe(valuation.totalPnlPct, roundPct),
    buys: state.buys,
    sells: state.sells,
    firstTradeAt: state.firstTradeAt.toISOString(),
    lastTradeAt: state.lastTradeAt.toISOString(),
  };
}

export function presentTotals(t: PnlTotals): PnlTotals {
  return {
    ...t,
    investedUsd: roundUsd(t.investedUsd),
    currentValueUsd: maybe(t.currentValueUsd, roundUsd),
    realizedPnlUsd: roundUsd(t.realizedPnlUsd),
    unrealizedPnlUsd: maybe(t.unrealizedPnlUsd, roundUsd),
    totalPnlUsd: maybe(t.totalPnlUsd, roundUsd),
    totalPnlPct: maybe(t.totalPnlPct, roundPct),
    winRate: maybe(t.winRate, (w) => Math.round(w * 10000) / 10000),
  };
}
