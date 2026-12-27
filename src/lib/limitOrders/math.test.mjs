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
  quotePriceFromUsd,
  usdPriceFromQuote,
  capFromUnit,
  capTicketValue,
  formatDisplayPrice,
  parseLimitQuote,
  quoteDecimals,
  isNativeQuote,
} from "./math.ts";

test("cap shorthand expands", () => {
  assert.equal(parseCapInput("500K"), 500_000);
  assert.equal(parseCapInput("1.5M"), 1_500_000);
  assert.equal(parseCapInput("5M"), 5_000_000);
});

test("ticket cap units treat 50 as millions or billions", () => {
  assert.equal(capFromUnit("50", "M"), 50_000_000);
  assert.equal(capFromUnit("1", "B"), 1_000_000_000);
  assert.equal(capFromUnit("50", "M") === 50, false);
  assert.deepEqual(capTicketValue(50_000_000), { amount: "50", unit: "M" });
  assert.deepEqual(capTicketValue(1_000_000_000), { amount: "1", unit: "B" });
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

test("ETH is a native 18-decimal limit quote", () => {
  assert.equal(parseLimitQuote("ETH"), "ETH");
  assert.equal(quoteDecimals("ETH"), 18);
  assert.equal(isNativeQuote("ETH"), true);
  assert.equal(isNativeQuote("WETH"), false);
});

test("display prices drop float noise", () => {
  assert.equal(formatDisplayPrice("0.559999999999999789"), "0.56");
  assert.equal(formatDisplayPrice("1.165345"), "1.165345");
});

test("USDC targets convert into the WETH quote and back", () => {
  assert.equal(quotePriceFromUsd("15", 3000), "0.005");
  assert.equal(usdPriceFromQuote("0.005", 3000), "15");
  assert.equal(quotePriceFromUsd("0.41", 1), "0.41");
  assert.equal(quotePriceFromUsd("15", 0), null);
});
