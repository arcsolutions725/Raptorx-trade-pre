/**
 * PnL over time, from RaptorX trades and a price series per token. Pure (no
 * I/O); builds on the average-cost engine (averageCost.ts).
 *
 * A trade is itself a price observation, so a position always has a price from
 * its first trade on, even when no market history is available.
 */
import { applyTrade, emptyPosition, toUnits, type PnlTrade, type PositionState } from "./averageCost";

/** [unix seconds, USD price], oldest first. */
export type PricePoint = readonly [t: number, price: number];

export interface TokenHistory {
  decimals: number;
  trades: readonly PnlTrade[];
  prices: readonly PricePoint[];
  /**
   * Part of the tracked holding still in the wallets (0..1). Tokens moved out
   * leave the PnL with their cost, like in valuePosition().
   */
  keptRatio: number;
}

const DAY_S = 86_400;
const seconds = (d: Date) => d.getTime() / 1000;

/** Last price at or before `t`, or null. */
export function priceAt(series: readonly PricePoint[], t: number): number | null {
  let lo = 0;
  let hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? null : series[lo - 1][1];
}

/** Keeps valid points only, sorted, one per time (the later one given wins). */
export function cleanSeries(points: readonly PricePoint[]): PricePoint[] {
  const byTime = new Map<number, number>();
  for (const [t, p] of points) {
    if (Number.isFinite(t) && t > 0 && Number.isFinite(p) && p > 0) byTime.set(Math.floor(t), p);
  }
  return [...byTime].sort((a, b) => a[0] - b[0]);
}

/** Market prices plus the prices the user actually traded at. */
export function withTradePrices(h: Pick<TokenHistory, "decimals" | "trades" | "prices">): PricePoint[] {
  const traded: PricePoint[] = [];
  for (const t of h.trades) {
    const u = toUnits(t.tokenAmountRaw, h.decimals);
    if (u > 0 && t.valueUsd > 0) traded.push([seconds(t.at), t.valueUsd / u]);
  }
  return cleanSeries([...h.prices, ...traded]);
}

const sorted = (trades: readonly PnlTrade[]) => [...trades].sort((a, b) => a.at.getTime() - b.at.getTime());

function pnlOf(state: PositionState, decimals: number, price: number | null, kept: number): number {
  if (state.holdingRaw === BigInt(0) || price == null) return state.realizedPnlUsd;
  return state.realizedPnlUsd + (toUnits(state.holdingRaw, decimals) * price - state.costBasisUsd) * kept;
}

/** Total PnL of several tokens at each time (unix seconds, oldest first). */
export function pnlSeries(tokens: readonly TokenHistory[], times: readonly number[]): number[] {
  const out = new Array<number>(times.length).fill(0);
  for (const tk of tokens) {
    const trades = sorted(tk.trades);
    if (!trades.length) continue;
    const prices = withTradePrices(tk);
    const last = seconds(trades[trades.length - 1].at);
    let state = emptyPosition();
    let i = 0;
    times.forEach((t, k) => {
      while (i < trades.length && seconds(trades[i].at) <= t) state = applyTrade(state, trades[i++]);
      // Tokens were moved out at an unknown time after the last trade.
      out[k] += pnlOf(state, tk.decimals, priceAt(prices, t), t >= last ? tk.keptRatio : 1);
    });
  }
  return out;
}

export interface PeriodResult {
  pnlUsd: number;
  /** What the percent is of: value at the start plus buys since. */
  baseUsd: number;
}

/**
 * PnL of one token between `from` and now. `from` null means all time.
 * `now` is the live valuation (after moved-out tokens were dropped).
 */
export function periodPnl(
  h: TokenHistory,
  now: { totalPnlUsd: number; investedUsd: number },
  from: number | null,
  /** Price at `from` when known better than the series (e.g. the 24h change). */
  priceAtFrom: number | null = null,
): PeriodResult {
  const trades = sorted(h.trades);
  if (from == null || !trades.length || seconds(trades[0].at) > from) {
    return { pnlUsd: now.totalPnlUsd, baseUsd: now.investedUsd };
  }
  let state = emptyPosition();
  let bought = 0;
  for (const t of trades) {
    if (seconds(t.at) <= from) state = applyTrade(state, t);
    else if (t.side === "buy") bought += t.valueUsd;
  }
  const price = priceAtFrom ?? priceAt(withTradePrices(h), from);
  const startValue = price == null ? 0 : toUnits(state.holdingRaw, h.decimals) * price * h.keptRatio;
  return {
    pnlUsd: now.totalPnlUsd - pnlOf(state, h.decimals, price, h.keptRatio),
    baseUsd: startValue + bought * h.keptRatio,
  };
}

export function percent(pnlUsd: number, baseUsd: number): number | null {
  return baseUsd > 0 ? (pnlUsd / baseUsd) * 100 : null;
}

/** `n` times from `from` to `to` (unix seconds), both included. */
export function timeGrid(from: number, to: number, n: number): number[] {
  if (n < 2 || to <= from) return [to];
  return Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
}

/** A series scaled to 0..1 (no amounts); a flat line is all 0.5. */
export function sparkShape(values: readonly number[]): number[] {
  if (values.length < 2) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (!(max > min)) return values.map(() => 0.5);
  return values.map((v) => Math.round(((v - min) / (max - min)) * 1000) / 1000);
}

/**
 * The price to value a traded token at when the market gives none.
 * - Market data unavailable (an outage): the last traded price, up to a week old.
 * - No market at all: the last traded price for a day (new pools are indexed
 *   late), then 0: the token can't be sold.
 */
export function fallbackPrice(
  answered: boolean,
  last: { price: number; at: Date } | null,
  now: Date,
): number | null {
  const age = last ? seconds(now) - seconds(last.at) : Infinity;
  if (!answered) return last && age <= 7 * DAY_S ? last.price : null;
  return last && age <= DAY_S ? last.price : 0;
}

/** How long a snapshot at this hour is kept: 3 = daily, 2 = six-hourly, 1 = hourly. */
export function snapshotKeep(hour: Date): 1 | 2 | 3 {
  const h = hour.getUTCHours();
  return h === 0 ? 3 : h % 6 === 0 ? 2 : 1;
}

export function startOfHour(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000);
}

/** Last snapshot at or before `t` (unix seconds), or null. */
export function snapshotAt<T extends { at: Date }>(rows: readonly T[], t: number): T | null {
  let found: T | null = null;
  for (const r of rows) {
    if (seconds(r.at) > t) break;
    found = r;
  }
  return found;
}
