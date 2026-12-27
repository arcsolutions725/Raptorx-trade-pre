/**
 * Average-cost PnL for one user's position in one token, from trades made on
 * RaptorX only. Pure (no I/O), so routes, scripts and tests share it.
 *
 * Rules
 * - Buy: holding += tokens received; cost basis += USD spent (fee included).
 * - Sell: only the part of a sale covered by the tracked holding counts.
 *   It realizes (USD received for that part) - (average cost of those tokens).
 *   Tokens that came from outside RaptorX are ignored, so selling them neither
 *   creates profit from nothing nor drives the holding below zero.
 * - Unrealized: holding x current price - remaining cost basis. Pass the
 *   on-chain balance to valuePosition() so tokens the user moved out of the
 *   wallet are dropped from the position (with their cost) instead of being
 *   valued as if still held.
 * - Percentages are percent values: 42.5 means +42.5%.
 *
 * USD values are JS numbers (display precision); token amounts are bigint
 * base units and stay exact. Rounding for display happens in the API layer.
 */
import type { PnlTotals } from "../contracts/trading";

export interface PnlTrade {
  side: "buy" | "sell";
  /** Tokens bought or sold, in base units. */
  tokenAmountRaw: bigint;
  /** USD spent on a buy (fee included) or received on a sell (after fee). */
  valueUsd: number;
  at: Date;
}

export interface PositionState {
  /** Tokens held from RaptorX trades. */
  holdingRaw: bigint;
  /** Cost of holdingRaw. */
  costBasisUsd: number;
  /** All USD spent on buys. */
  investedUsd: number;
  /** All tokens bought. */
  boughtRaw: bigint;
  /** Sold tokens that were counted (never more than was held at the time). */
  soldTrackedRaw: bigint;
  /** USD received for the counted part of sells. */
  proceedsUsd: number;
  realizedPnlUsd: number;
  buys: number;
  sells: number;
  firstTradeAt: Date | null;
  lastTradeAt: Date | null;
}

export interface PositionValuation {
  status: "open" | "closed";
  /** Tracked holding, capped at the on-chain balance when one was given. */
  holdingRaw: bigint;
  costBasisUsd: number;
  /** investedUsd minus the cost of tokens moved out of the wallet. */
  investedUsd: number;
  /** Open: average cost of what is held. Closed: average buy price. */
  avgEntryPriceUsd: number | null;
  /** Average price of the counted sells, or null with none. */
  avgExitPriceUsd: number | null;
  /** 0 when closed; null when open and no price is known. */
  currentValueUsd: number | null;
  unrealizedPnlUsd: number | null;
  totalPnlUsd: number | null;
  totalPnlPct: number | null;
}

// BigInt() rather than ZERO literals: the backend's tsconfig targets ES2017.
const ZERO = BigInt(0);
const SCALE = BigInt(10) ** BigInt(18);

/** num / den as a number, without losing precision on large bigints. */
function ratio(num: bigint, den: bigint): number {
  if (den === ZERO) return 0;
  return Number((num * SCALE) / den) / 1e18;
}

/** Base units -> whole tokens, as a number (display precision). */
export function toUnits(raw: bigint, decimals: number): number {
  return Number(raw) / 10 ** decimals;
}

export function emptyPosition(): PositionState {
  return {
    holdingRaw: ZERO,
    costBasisUsd: 0,
    investedUsd: 0,
    boughtRaw: ZERO,
    soldTrackedRaw: ZERO,
    proceedsUsd: 0,
    realizedPnlUsd: 0,
    buys: 0,
    sells: 0,
    firstTradeAt: null,
    lastTradeAt: null,
  };
}

export function applyTrade(state: PositionState, trade: PnlTrade): PositionState {
  if (trade.tokenAmountRaw <= ZERO) {
    throw new RangeError("tokenAmountRaw must be positive");
  }
  if (!Number.isFinite(trade.valueUsd) || trade.valueUsd < 0) {
    throw new RangeError("valueUsd must be a finite, non-negative number");
  }

  const next: PositionState = {
    ...state,
    firstTradeAt:
      state.firstTradeAt && state.firstTradeAt <= trade.at ? state.firstTradeAt : trade.at,
    lastTradeAt: state.lastTradeAt && state.lastTradeAt >= trade.at ? state.lastTradeAt : trade.at,
  };

  if (trade.side === "buy") {
    next.holdingRaw += trade.tokenAmountRaw;
    next.boughtRaw += trade.tokenAmountRaw;
    next.costBasisUsd += trade.valueUsd;
    next.investedUsd += trade.valueUsd;
    next.buys += 1;
    return next;
  }

  next.sells += 1;
  const counted = trade.tokenAmountRaw < state.holdingRaw ? trade.tokenAmountRaw : state.holdingRaw;
  if (counted === ZERO) return next; // nothing tracked to sell

  const costOut =
    counted === state.holdingRaw
      ? state.costBasisUsd
      : state.costBasisUsd * ratio(counted, state.holdingRaw);
  const proceeds = trade.valueUsd * ratio(counted, trade.tokenAmountRaw);

  next.holdingRaw = state.holdingRaw - counted;
  next.costBasisUsd = next.holdingRaw === ZERO ? 0 : state.costBasisUsd - costOut;
  next.soldTrackedRaw += counted;
  next.proceedsUsd += proceeds;
  next.realizedPnlUsd += proceeds - costOut;
  return next;
}

/** Replays trades in time order from an empty position. */
export function replayTrades(trades: readonly PnlTrade[]): PositionState {
  return [...trades]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .reduce(applyTrade, emptyPosition());
}

/**
 * Splits a token's trades into rounds. A round ends when the tracked holding
 * returns to zero; the next buy starts a new current position.
 */
export function splitTradeCycles(trades: readonly PnlTrade[]): PnlTrade[][] {
  const ordered = [...trades].sort((a, b) => a.at.getTime() - b.at.getTime());
  const cycles: PnlTrade[][] = [];
  let current: PnlTrade[] = [];
  let holding = ZERO;
  for (const trade of ordered) {
    if (holding === ZERO && current.length > 0 && trade.side === "buy") {
      cycles.push(current);
      current = [];
    }
    current.push(trade);
    if (trade.side === "buy") holding += trade.tokenAmountRaw;
    else holding -= trade.tokenAmountRaw < holding ? trade.tokenAmountRaw : holding;
  }
  if (current.length) cycles.push(current);
  return cycles;
}

export function valuePosition(
  state: PositionState,
  opts: { decimals: number; priceUsd: number | null; onChainBalanceRaw?: bigint },
): PositionValuation {
  let holding = state.holdingRaw;
  let cost = state.costBasisUsd;
  let movedOutCost = 0;
  if (opts.onChainBalanceRaw !== undefined && opts.onChainBalanceRaw < holding) {
    const kept = opts.onChainBalanceRaw < ZERO ? ZERO : opts.onChainBalanceRaw;
    const keptCost = cost * ratio(kept, holding);
    movedOutCost = cost - keptCost;
    cost = keptCost;
    holding = kept;
  }

  const open = holding > ZERO;
  const units = toUnits(holding, opts.decimals);
  const avgEntryPriceUsd = open
    ? units > 0
      ? cost / units
      : null
    : state.boughtRaw > ZERO
      ? state.investedUsd / toUnits(state.boughtRaw, opts.decimals)
      : null;
  const avgExitPriceUsd =
    state.soldTrackedRaw > ZERO
      ? state.proceedsUsd / toUnits(state.soldTrackedRaw, opts.decimals)
      : null;

  const currentValueUsd = !open ? 0 : opts.priceUsd == null ? null : units * opts.priceUsd;
  const unrealizedPnlUsd = currentValueUsd == null ? null : open ? currentValueUsd - cost : 0;
  const totalPnlUsd = unrealizedPnlUsd == null ? null : state.realizedPnlUsd + unrealizedPnlUsd;
  const investedUsd = state.investedUsd - movedOutCost;
  const totalPnlPct =
    totalPnlUsd == null || investedUsd <= 0 ? null : (totalPnlUsd / investedUsd) * 100;

  return {
    status: open ? "open" : "closed",
    holdingRaw: holding,
    costBasisUsd: open ? cost : 0,
    investedUsd,
    avgEntryPriceUsd,
    avgExitPriceUsd,
    currentValueUsd,
    unrealizedPnlUsd,
    totalPnlUsd,
    totalPnlPct,
  };
}

export function summarizePositions(
  positions: readonly { state: PositionState; valuation: PositionValuation }[],
): PnlTotals {
  let investedUsd = 0;
  let realizedPnlUsd = 0;
  let currentValueUsd: number | null = 0;
  let unrealizedPnlUsd: number | null = 0;
  let trades = 0;
  let open = 0;
  let closed = 0;
  let closedWins = 0;

  for (const { state, valuation } of positions) {
    investedUsd += valuation.investedUsd;
    realizedPnlUsd += state.realizedPnlUsd;
    trades += state.buys + state.sells;
    if (valuation.status === "open") {
      open += 1;
      currentValueUsd =
        currentValueUsd == null || valuation.currentValueUsd == null
          ? null
          : currentValueUsd + valuation.currentValueUsd;
      unrealizedPnlUsd =
        unrealizedPnlUsd == null || valuation.unrealizedPnlUsd == null
          ? null
          : unrealizedPnlUsd + valuation.unrealizedPnlUsd;
    } else {
      closed += 1;
      if (state.realizedPnlUsd > 0) closedWins += 1;
    }
  }

  const totalPnlUsd = unrealizedPnlUsd == null ? null : realizedPnlUsd + unrealizedPnlUsd;
  return {
    investedUsd,
    currentValueUsd,
    realizedPnlUsd,
    unrealizedPnlUsd,
    totalPnlUsd,
    totalPnlPct: totalPnlUsd == null || investedUsd <= 0 ? null : (totalPnlUsd / investedUsd) * 100,
    winRate: closed > 0 ? closedWins / closed : null,
    openPositions: open,
    closedPositions: closed,
    trades,
  };
}
