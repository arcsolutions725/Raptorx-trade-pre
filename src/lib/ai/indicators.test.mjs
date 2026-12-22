import { test } from "node:test";
import assert from "node:assert/strict";
import { rsi, macd, ema, analyzeCandles } from "./indicators.ts";

// Wilder's worked example (New Concepts in Technical Trading Systems): RSI 70.5 then 66.3
const CLOSES = [
  44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0, 46.03,
  46.41, 46.22, 45.64,
];

test("RSI matches Wilder's worked example", () => {
  const r = rsi(CLOSES, 14);
  assert.ok(Number.isNaN(r[13]));
  assert.ok(Math.abs(r[14] - 70.5) < 0.2, `got ${r[14]}`);
  assert.ok(Math.abs(r[15] - 66.3) < 0.2, `got ${r[15]}`);
});

test("EMA starts at the simple average of its first period", () => {
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.equal(e[2], 2);
  assert.equal(e[3], 3);
});

test("MACD turns positive in a steady uptrend and its histogram is line minus signal", () => {
  const up = Array.from({ length: 60 }, (_, i) => 100 + i);
  const m = macd(up);
  const last = up.length - 1;
  assert.ok(m.line[last] > 0);
  assert.ok(Math.abs(m.hist[last] - (m.line[last] - m.signal[last])) < 1e-9);
});

test("analyzeCandles reads support below and resistance above the price", () => {
  const candles = Array.from({ length: 120 }, (_, i) => {
    const c = 10 + Math.sin(i / 6) * 2;
    return { t: i * 3600, o: c, h: c + 0.2, l: c - 0.2, c, v: 1000 };
  });
  const a = analyzeCandles(candles);
  assert.equal(a.candles, 120);
  assert.ok(a.support.every((s) => s < a.price));
  assert.ok(a.resistance.every((r) => r > a.price));
  assert.ok(a.rsi.currentValue >= 0 && a.rsi.currentValue <= 100);
  assert.equal(a.macd.macdLine.length, 30);
});
