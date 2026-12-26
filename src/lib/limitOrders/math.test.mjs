// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/math.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capEligible,
  effectiveLimit,
  impliedPrice,
  minOutputRaw,
  parseCapInput,
  priceEligible,
} from "./math.ts";

test("cap shorthand expands", () => {
  assert.equal(parseCapInput("500K"), 500_000);
  assert.equal(parseCapInput("1.5M"), 1_500_000);
  assert.equal(parseCapInput("5M"), 5_000_000);
});

test("supply example from the requirement", () => {
  assert.equal(impliedPrice(5_000_000, 1_000_000_000, 1), "0.005");
  assert.equal(impliedPrice(5_000_000, 1_250_000_000, 1), "0.004");
  assert.equal(effectiveLimit("buy", "0.005", "0.004"), "0.004");
  assert.equal(effectiveLimit("buy", "0.005", impliedPrice(5_000_000, 800_000_000, 1)), "0.005");
});

test("price and cap triggers include equality", () => {
  assert.equal(priceEligible("buy", "0.005", "0.005"), true);
  assert.equal(priceEligible("buy", "0.0051", "0.005"), false);
  assert.equal(priceEligible("sell", "0.008", "0.008"), true);
  assert.equal(capEligible("buy", 4_000_000, 4_000_000), true);
  assert.equal(capEligible("sell", 5_000_000, 5_000_000), true);
});

test("100 USDC buy at 0.005 requires 20,000 tokens", () => {
  const min = minOutputRaw(100_000_000n, 6, 18, "0.005", "buy");
  assert.equal(min, 20_000n * 10n ** 18n);
});

test("sell floor requires the full quote out", () => {
  const min = minOutputRaw(10_000n * 10n ** 18n, 18, 6, "0.008", "sell");
  assert.equal(min, 80_000_000n);
});

test("8-decimal tokens keep integer minimums", () => {
  const min = minOutputRaw(100_000_000n, 6, 8, "0.005", "buy");
  assert.equal(min, 20_000n * 10n ** 8n);
});

test("an FX move changes the implied cap price", () => {
  assert.equal(impliedPrice(5_000_000, 1_000_000_000, 1), "0.005");
  const moved = impliedPrice(5_000_000, 1_000_000_000, 0.99);
  assert.ok(moved && Number(moved) > 0.005);
});

test("missing supply never implies a cap price", () => {
  assert.equal(impliedPrice(5_000_000, 0, 1), null);
});

test("WETH sells keep 18-decimal quote minimums", () => {
  const min = minOutputRaw(10n ** 18n, 18, 18, "0.5", "sell");
  assert.equal(min, 5n * 10n ** 17n);
});

test("tiny prices still round the minimum up", () => {
  const min = minOutputRaw(1_000_000n, 6, 18, "0.00000001", "buy");
  assert.equal(min > 0n, true);
});
