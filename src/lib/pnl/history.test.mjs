// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanSeries,
  fallbackPrice,
  percent,
  periodPnl,
  pnlSeries,
  priceAt,
  snapshotAt,
  snapshotKeep,
  sparkShape,
  startOfHour,
  timeGrid,
  withTradePrices,
} from "./history.ts";
import { replayTrades, valuePosition } from "./averageCost.ts";

const E18 = BigInt(10) ** BigInt(18);
const T0 = Date.UTC(2026, 10, 1) / 1000;
const DAY = 86_400;
const trade = (side, tokens, valueUsd, t) => ({
  side,
  tokenAmountRaw: (BigInt(Math.round(tokens * 1e6)) * E18) / BigInt(1e6),
  valueUsd,
  at: new Date(t * 1000),
});
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const history = (trades, prices = [], keptRatio = 1) => ({ decimals: 18, trades, prices, keptRatio });
const live = (trades, priceUsd, onChainBalanceRaw) => valuePosition(replayTrades(trades), { decimals: 18, priceUsd, onChainBalanceRaw });

test("priceAt: last price at or before the time", () => {
  const s = [[10, 1], [20, 2], [30, 3]];
  assert.equal(priceAt(s, 9), null);
  assert.equal(priceAt(s, 10), 1);
  assert.equal(priceAt(s, 29), 2);
  assert.equal(priceAt(s, 1000), 3);
  assert.equal(priceAt([], 5), null);
});

test("cleanSeries drops bad points, sorts, and keeps one per second", () => {
  assert.deepEqual(cleanSeries([[20, 2], [10, 1], [10, 1.5], [NaN, 1], [30, -1], [40, 0], [50, Infinity], [-5, 1]]), [[10, 1.5], [20, 2]]);
});

test("trades are price observations", () => {
  const s = withTradePrices(history([trade("buy", 10, 20, T0)], [[T0 + 100, 3]]));
  assert.deepEqual(s, [[T0, 2], [T0 + 100, 3]]);
  // A trade without a USD value is not a price of zero.
  assert.deepEqual(withTradePrices(history([trade("buy", 10, 0, T0)])), []);
});

test("pnlSeries: zero before the first trade, follows the price, then the realized profit", () => {
  const trades = [trade("buy", 10, 20, T0), trade("sell", 10, 50, T0 + 3 * DAY)];
  const s = pnlSeries([history(trades, [[T0 + DAY, 4], [T0 + 2 * DAY, 1]])], [T0 - 1, T0, T0 + DAY, T0 + 2 * DAY, T0 + 3 * DAY, T0 + 9 * DAY]);
  [0, 0, 20, -10, 30, 30].forEach((want, i) => near(s[i], want));
});

test("pnlSeries adds tokens up and works without market history", () => {
  const a = history([trade("buy", 10, 20, T0)], [[T0 + DAY, 3]]);
  const b = history([trade("buy", 1, 5, T0), trade("sell", 1, 8, T0 + DAY)]);
  near(pnlSeries([a, b], [T0 + DAY])[0], 10 + 3);
});

test("pnlSeries: the last point matches the live valuation", () => {
  const trades = [trade("buy", 10, 20, T0), trade("buy", 5, 30, T0 + DAY), trade("sell", 4, 25, T0 + 2 * DAY)];
  const now = T0 + 5 * DAY;
  const series = pnlSeries([history(trades, [[now, 7]])], [now]);
  near(series[0], live(trades, 7).totalPnlUsd);
});

test("tokens moved out leave the series with their cost, as in the live valuation", () => {
  const trades = [trade("buy", 10, 20, T0)];
  const v = live(trades, 4, BigInt(4) * E18);
  const now = T0 + DAY;
  near(pnlSeries([history(trades, [[now, 4]], 0.4)], [now])[0], v.totalPnlUsd);
});

test("period ALL equals the live total, as a percent of everything spent", () => {
  const trades = [trade("buy", 10, 20, T0)];
  const v = live(trades, 3);
  const r = periodPnl(history(trades), { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd }, null);
  near(r.pnlUsd, 10);
  near(percent(r.pnlUsd, r.baseUsd), 50);
});

test("a period covers only the change since it began", () => {
  const trades = [trade("buy", 10, 20, T0)];
  const prices = [[T0 + DAY, 5], [T0 + 3 * DAY, 6]];
  const v = live(trades, 6);
  const r = periodPnl(history(trades, prices), { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd }, T0 + 2 * DAY);
  near(r.pnlUsd, 10); // 10 tokens x (6 - 5)
  near(r.baseUsd, 50); // worth 50 when the period began
  near(percent(r.pnlUsd, r.baseUsd), 20);
});

test("a position opened inside the period counts in full", () => {
  const trades = [trade("buy", 10, 20, T0)];
  const v = live(trades, 3);
  const r = periodPnl(history(trades), { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd }, T0 - DAY);
  near(r.pnlUsd, 10);
  near(r.baseUsd, 20);
});

test("buys inside the period add to the base, and a better start price wins", () => {
  const trades = [trade("buy", 10, 20, T0), trade("buy", 10, 60, T0 + 2 * DAY)];
  const v = live(trades, 6);
  const r = periodPnl(history(trades, [[T0 + DAY, 1]]), { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd }, T0 + DAY, 5);
  near(r.pnlUsd, 40 - 30); // total +40 now, +30 at the start price of 5
  near(r.baseUsd, 50 + 60);
});

test("a position closed before the period made nothing in it", () => {
  const trades = [trade("buy", 10, 20, T0), trade("sell", 10, 50, T0 + DAY)];
  const v = live(trades, 9);
  const r = periodPnl(history(trades), { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd }, T0 + 5 * DAY);
  near(r.pnlUsd, 0);
  near(r.baseUsd, 0);
  assert.equal(percent(r.pnlUsd, r.baseUsd), null);
});

test("the sum of back-to-back periods is the total", () => {
  const trades = [trade("buy", 10, 20, T0), trade("sell", 3, 12, T0 + 2 * DAY), trade("buy", 4, 30, T0 + 4 * DAY)];
  const h = history(trades, [[T0 + DAY, 3], [T0 + 3 * DAY, 5], [T0 + 6 * DAY, 8]]);
  const v = live(trades, 8);
  const now = { totalPnlUsd: v.totalPnlUsd, investedUsd: v.investedUsd };
  const recent = periodPnl(h, now, T0 + 3 * DAY).pnlUsd;
  const before = pnlSeries([h], [T0 + 3 * DAY])[0];
  near(recent + before, v.totalPnlUsd);
});

test("spark shapes carry no amounts", () => {
  assert.deepEqual(sparkShape([100, 300, 200]), [0, 1, 0.5]);
  assert.deepEqual(sparkShape([5, 5, 5]), [0.5, 0.5, 0.5]);
  assert.deepEqual(sparkShape([1]), []);
  for (const x of sparkShape([-1e9, 12, 1e9, 3])) assert.ok(x >= 0 && x <= 1);
});

test("timeGrid includes both ends", () => {
  assert.deepEqual(timeGrid(0, 10, 3), [0, 5, 10]);
  assert.deepEqual(timeGrid(10, 10, 5), [10]);
});

test("fallback price: an outage keeps the last price, a dead market becomes zero", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const ago = (h) => ({ price: 2, at: new Date(now.getTime() - h * 3_600_000) });
  assert.equal(fallbackPrice(false, ago(48), now), 2);
  assert.equal(fallbackPrice(false, ago(24 * 8), now), null);
  assert.equal(fallbackPrice(false, null, now), null);
  assert.equal(fallbackPrice(true, ago(2), now), 2);
  assert.equal(fallbackPrice(true, ago(30), now), 0);
  assert.equal(fallbackPrice(true, null, now), 0);
});

test("a rugged token counts as a full loss", () => {
  const trades = [trade("buy", 10, 20, T0)];
  near(live(trades, 0).totalPnlUsd, -20);
  near(live(trades, 0).totalPnlPct, -100);
});

test("snapshots: kept daily at midnight, six-hourly, else hourly", () => {
  assert.equal(snapshotKeep(new Date("2026-12-01T00:00:00Z")), 3);
  assert.equal(snapshotKeep(new Date("2026-12-01T18:00:00Z")), 2);
  assert.equal(snapshotKeep(new Date("2026-12-01T19:00:00Z")), 1);
  assert.equal(startOfHour(new Date("2026-12-01T19:59:59.999Z")).toISOString(), "2026-12-01T19:00:00.000Z");
});

test("snapshotAt: the last one at or before the time", () => {
  const rows = [10, 20, 30].map((s) => ({ at: new Date(s * 1000), v: s }));
  assert.equal(snapshotAt(rows, 5), null);
  assert.equal(snapshotAt(rows, 20).v, 20);
  assert.equal(snapshotAt(rows, 99).v, 30);
});
