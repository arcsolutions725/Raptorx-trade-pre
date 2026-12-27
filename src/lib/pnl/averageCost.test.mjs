// Tests for the average-cost PnL engine. Run from the backend folder:
//   node --test src/lib/pnl/averageCost.test.mjs
// (Node 22.18+ runs the imported .ts file directly. This file is .mjs so the
// app's TypeScript build, which targets ES2017, ignores it.)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyTrade,
  emptyPosition,
  replayTrades,
  splitTradeCycles,
  summarizePositions,
  valuePosition,
} from "./averageCost.ts";

const D = 18;
const t = (n) => BigInt(n) * 10n ** 18n;
const at = (day) => new Date(Date.UTC(2026, 10, day));
const buy = (tokens, usd, day) => ({ side: "buy", tokenAmountRaw: t(tokens), valueUsd: usd, at: at(day) });
const sell = (tokens, usd, day) => ({ side: "sell", tokenAmountRaw: t(tokens), valueUsd: usd, at: at(day) });
const close = (a, b) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("partial sell realizes against average cost; the rest is unrealized", () => {
  const s = replayTrades([buy(100, 100, 1), sell(50, 150, 2)]);
  close(s.realizedPnlUsd, 100);
  assert.equal(s.holdingRaw, t(50));
  close(s.costBasisUsd, 50);
  const v = valuePosition(s, { decimals: D, priceUsd: 3 });
  assert.equal(v.status, "open");
  close(v.currentValueUsd, 150);
  close(v.unrealizedPnlUsd, 100);
  close(v.totalPnlUsd, 200);
  close(v.totalPnlPct, 200);
  close(v.avgEntryPriceUsd, 1);
  close(v.avgExitPriceUsd, 3);
});

test("selling more than tracked counts only the tracked part", () => {
  const s = replayTrades([buy(10, 10, 1), sell(20, 40, 2)]);
  assert.equal(s.holdingRaw, 0n);
  close(s.proceedsUsd, 20);
  close(s.realizedPnlUsd, 10);
  const v = valuePosition(s, { decimals: D, priceUsd: 5 });
  assert.equal(v.status, "closed");
  close(v.currentValueUsd, 0);
  close(v.totalPnlPct, 100);
  close(v.avgExitPriceUsd, 2);
});

test("a sell with nothing tracked changes no PnL", () => {
  const s = applyTrade(emptyPosition(), sell(5, 5, 1));
  assert.equal(s.realizedPnlUsd, 0);
  assert.equal(s.sells, 1);
  assert.equal(s.holdingRaw, 0n);
});

test("tokens moved out of the wallet are dropped with their cost", () => {
  const s = replayTrades([buy(100, 100, 1)]);
  const v = valuePosition(s, { decimals: D, priceUsd: 2, onChainBalanceRaw: t(40) });
  assert.equal(v.holdingRaw, t(40));
  close(v.costBasisUsd, 40);
  close(v.investedUsd, 40);
  close(v.unrealizedPnlUsd, 40);
  close(v.totalPnlPct, 100);
});

test("buying after a sell blends the average cost", () => {
  const s = replayTrades([buy(100, 100, 1), sell(50, 60, 2), buy(50, 150, 3)]);
  close(s.costBasisUsd, 200);
  close(valuePosition(s, { decimals: D, priceUsd: 2 }).avgEntryPriceUsd, 2);
});

test("a full sell ends a round; the next buy is a new current position", () => {
  const cycles = splitTradeCycles([buy(100, 100, 1), sell(100, 130, 2), buy(40, 20, 3)]);
  assert.equal(cycles.length, 2);
  const past = replayTrades(cycles[0]);
  const current = replayTrades(cycles[1]);
  assert.equal(past.holdingRaw, 0n);
  close(past.realizedPnlUsd, 30);
  assert.equal(current.holdingRaw, t(40));
  close(current.costBasisUsd, 20);
  close(current.realizedPnlUsd, 0);
  const live = valuePosition(current, { decimals: D, priceUsd: 1 });
  assert.equal(live.status, "open");
  close(live.unrealizedPnlUsd, 20);
});

test("a partial sell stays in the same round", () => {
  const cycles = splitTradeCycles([buy(100, 100, 1), sell(40, 50, 2), buy(10, 20, 3)]);
  assert.equal(cycles.length, 1);
  assert.equal(replayTrades(cycles[0]).holdingRaw, t(70));
});

test("trades out of order are replayed by time", () => {
  const s = replayTrades([sell(50, 150, 2), buy(100, 100, 1)]);
  close(s.realizedPnlUsd, 100);
  assert.deepEqual(s.firstTradeAt, at(1));
  assert.deepEqual(s.lastTradeAt, at(2));
});

test("an unknown price leaves value and PnL unknown, not zero", () => {
  const v = valuePosition(replayTrades([buy(1, 10, 1)]), { decimals: D, priceUsd: null });
  assert.equal(v.currentValueUsd, null);
  assert.equal(v.totalPnlUsd, null);
  assert.equal(v.totalPnlPct, null);
});

test("summary: totals, and win rate over closed positions", () => {
  const win = replayTrades([buy(10, 100, 1), sell(10, 150, 2)]);
  const lose = replayTrades([buy(10, 100, 1), sell(10, 60, 2)]);
  const open = replayTrades([buy(10, 100, 1)]);
  const totals = summarizePositions([
    { state: win, valuation: valuePosition(win, { decimals: D, priceUsd: 1 }) },
    { state: lose, valuation: valuePosition(lose, { decimals: D, priceUsd: 1 }) },
    { state: open, valuation: valuePosition(open, { decimals: D, priceUsd: 12 }) },
  ]);
  close(totals.investedUsd, 300);
  close(totals.realizedPnlUsd, 10);
  close(totals.unrealizedPnlUsd, 20);
  close(totals.totalPnlUsd, 30);
  close(totals.totalPnlPct, 10);
  close(totals.winRate, 0.5);
  assert.equal(totals.openPositions, 1);
  assert.equal(totals.closedPositions, 2);
  assert.equal(totals.trades, 5);
});

test("rejects zero amounts and invalid USD values", () => {
  assert.throws(() => applyTrade(emptyPosition(), { ...buy(1, 1, 1), tokenAmountRaw: 0n }), RangeError);
  assert.throws(() => applyTrade(emptyPosition(), buy(1, Number.NaN, 1)), RangeError);
});
