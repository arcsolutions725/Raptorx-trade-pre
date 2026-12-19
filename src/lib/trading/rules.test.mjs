// Risk warnings, number formatting and swap points.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/rules.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { assessRisk, isBlockedToken } from "./risk.ts";
import { sig6 } from "./format.ts";
import { calculateProfitBonus, calculateSwapPoints } from "../points/swapPoints.ts";
import { applyTrade, replayTrades } from "../pnl/averageCost.ts";

const safe = { liquidityUsd: 2_000_000, pairCreatedAt: new Date("2025-01-01"), sellTaxBps: 0, buyTaxBps: 0, priceImpactBps: 10 };

test("a deep, old, untaxed token has no warning", () => {
  assert.deepEqual(assessRisk(safe), { level: "none", reasons: [] });
});

test("liquidity thresholds", () => {
  assert.equal(assessRisk({ ...safe, liquidityUsd: 50_000 }).level, "warning");
  assert.equal(assessRisk({ ...safe, liquidityUsd: 5_000 }).level, "danger");
  assert.equal(assessRisk({ ...safe, liquidityUsd: null }).level, "warning");
});

test("honeypot and tax", () => {
  const honeypot = assessRisk({ ...safe, sellTaxBps: 9_900 });
  assert.equal(honeypot.level, "danger");
  assert.match(honeypot.reasons[0], /not be able to sell/);
  assert.equal(assessRisk({ ...safe, buyTaxBps: 300 }).level, "warning");
  assert.equal(assessRisk({ ...safe, sellTaxBps: 1_500 }).level, "danger");
});

test("price impact and age", () => {
  assert.equal(assessRisk({ ...safe, priceImpactBps: 600 }).level, "warning");
  assert.equal(assessRisk({ ...safe, priceImpactBps: 2_000 }).level, "danger");
  const now = new Date("2026-06-01T12:00:00Z");
  assert.equal(assessRisk({ ...safe, pairCreatedAt: new Date("2026-06-01T02:00:00Z"), now }).level, "warning");
});

test("blocked tokens come from the BLOCKED_TOKENS env too", () => {
  const t = "0x9f4c76f421f47b3c234f841f477897f1d895177d";
  assert.equal(isBlockedToken(t), false);
  process.env.BLOCKED_TOKENS = ` 0xABC, ${t.toUpperCase().replace("0X", "0x")} `;
  assert.equal(isBlockedToken(t), true);
  delete process.env.BLOCKED_TOKENS;
});

test("sig6 never uses exponent notation", () => {
  assert.equal(sig6(78.0123456), "78.0123");
  assert.equal(sig6(1234567.89), "1234568");
  assert.equal(sig6(0.000000123456789), "0.000000123457");
  assert.equal(sig6(1e-20), "0.00000000000000000001");
  assert.equal(sig6(0), "0");
  assert.equal(sig6(Number.NaN), "0");
});

test("trade points: 2 per $1, from $1, at most 20,000", () => {
  assert.equal(calculateSwapPoints(0.99), 0);
  assert.equal(calculateSwapPoints(4.75), 9);
  assert.equal(calculateSwapPoints(100), 200);
  assert.equal(calculateSwapPoints(9_999.99), 19_999);
  assert.equal(calculateSwapPoints(50_000), 20_000);
  assert.equal(calculateSwapPoints(Number.POSITIVE_INFINITY), 0);
  assert.equal(calculateSwapPoints(Number.NaN), 0);
});

test("profit bonus: 10 per $1 of profit, from $1 and a 2% return, at most 50,000", () => {
  assert.equal(calculateProfitBonus(50, 100), 500);
  assert.equal(calculateProfitBonus(0.9, 5), 0); // under $1
  assert.equal(calculateProfitBonus(15, 1_000), 0); // 1.5% return
  assert.equal(calculateProfitBonus(20, 1_000), 200); // 2% return
  assert.equal(calculateProfitBonus(-30, 100), 0); // a loss takes nothing away
  assert.equal(calculateProfitBonus(10_000, 1_000), 50_000);
  assert.equal(calculateProfitBonus(10, 0), 0);
});

test("a sale's bonus follows the portfolio's average cost", () => {
  const at = new Date("2026-12-01");
  const before = replayTrades([
    { side: "buy", tokenAmountRaw: 100n, valueUsd: 100, at },
    { side: "buy", tokenAmountRaw: 100n, valueUsd: 300, at },
  ]);
  // half the position (cost $200) sold for $300: $100 profit
  const after = applyTrade(before, { side: "sell", tokenAmountRaw: 100n, valueUsd: 300, at });
  const pnl = after.realizedPnlUsd - before.realizedPnlUsd;
  const cost = before.costBasisUsd - after.costBasisUsd;
  assert.equal(pnl, 100);
  assert.equal(cost, 200);
  assert.equal(calculateSwapPoints(300) + calculateProfitBonus(pnl, cost), 600 + 1_000);
  // tokens never bought on RaptorX make no profit
  const outside = applyTrade(replayTrades([]), { side: "sell", tokenAmountRaw: 100n, valueUsd: 300, at });
  assert.equal(outside.realizedPnlUsd, 0);
});
