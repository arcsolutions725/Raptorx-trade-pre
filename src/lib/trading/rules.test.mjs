// Risk warnings, number formatting and swap points.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/rules.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { assessRisk, isBlockedToken } from "./risk.ts";
import { sig6 } from "./format.ts";
import { calculateSwapPoints } from "../points/swapPoints.ts";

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

test("swap points tiers", () => {
  assert.equal(calculateSwapPoints(99.99), 0);
  assert.equal(calculateSwapPoints(100), 250);
  assert.equal(calculateSwapPoints(999), 500);
  assert.equal(calculateSwapPoints(1000), 1500);
  assert.equal(calculateSwapPoints(10_000), 10_000);
  assert.equal(calculateSwapPoints(Number.POSITIVE_INFINITY), 0);
});
