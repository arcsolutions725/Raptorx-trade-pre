// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  parseTradeFeeRecipient,
  parseTradeFeeBps,
  tradeFeeConfig,
  formatFeeBps,
  tradeFeeUnits,
  buyOrderBudget,
  minBuyBudget,
  usdToUnits,
  unitsToUsd,
} = await import("./fee.ts");

const ADDR = "0x1111111111111111111111111111111111111111";

test("recipient: a non-zero 0x address, trimmed", () => {
  assert.equal(parseTradeFeeRecipient(` ${ADDR} `), ADDR);
  assert.equal(parseTradeFeeRecipient("0x0000000000000000000000000000000000000000"), null);
  assert.equal(parseTradeFeeRecipient("0x123"), null);
  assert.equal(parseTradeFeeRecipient("vitalik.eth"), null);
  assert.equal(parseTradeFeeRecipient(undefined), null);
});

test("rate: 1% unless set, capped at 3%", () => {
  assert.equal(parseTradeFeeBps(undefined), 100);
  assert.equal(parseTradeFeeBps(""), 100);
  assert.equal(parseTradeFeeBps("50"), 50);
  assert.equal(parseTradeFeeBps("0"), 0);
  assert.equal(parseTradeFeeBps("1000"), 300);
  assert.equal(parseTradeFeeBps("1.5"), 100);
  assert.equal(parseTradeFeeBps("-5"), 100);
});

test("config: off without an address or at 0%", () => {
  assert.deepEqual(tradeFeeConfig({ recipient: ADDR }), { bps: 100, recipient: ADDR });
  assert.equal(tradeFeeConfig({ recipient: "" }), null);
  assert.equal(tradeFeeConfig({ recipient: ADDR, bps: "0" }), null);
  assert.equal(formatFeeBps(100), "1%");
  assert.equal(formatFeeBps(50), "0.5%");
  assert.equal(formatFeeBps(125), "1.25%");
});

test("fee units: 1% of the notional, rounded down", () => {
  assert.equal(tradeFeeUnits(10_000_000n, 100), 100_000n); // $10 USDC (6 decimals) -> $0.10
  assert.equal(tradeFeeUnits(99n, 100), 0n);
  assert.equal(tradeFeeUnits(0n, 100), 0n);
  assert.equal(tradeFeeUnits(10n ** 18n, 100), 10n ** 16n); // 1 USDT (18 decimals) -> 0.01
});

test("buy budget: order + 1% of the order fits the amount typed", () => {
  for (const budget of [1, 1.01, 5, 10, 123.45, 9999.99]) {
    const order = buyOrderBudget(budget, 100);
    assert.ok(order + order * 0.01 <= budget + 1e-9, `${budget}: ${order}`);
    assert.ok(budget - (order + order * 0.01) < 0.00002, `${budget}: no more than rounding left over`);
  }
  assert.equal(buyOrderBudget(10, 0), 10);
  assert.equal(buyOrderBudget(0, 100), 0);
});

test("minimum buy including the fee", () => {
  assert.equal(minBuyBudget(1, 100), 1.01);
  assert.ok(buyOrderBudget(minBuyBudget(1, 100), 100) >= 1 - 1e-6);
  assert.equal(minBuyBudget(1, 0), 1);
  assert.equal(minBuyBudget(0.01, 100), 0.02);
});

test("usd <-> raw units for 6 and 18 decimals", () => {
  assert.equal(usdToUnits(1.5, 6), 1_500_000n);
  assert.equal(usdToUnits(1.5, 18), 1_500_000_000_000_000_000n);
  assert.equal(usdToUnits(0.1234567, 6), 123_456n);
  assert.equal(usdToUnits(-1, 6), 0n);
  assert.equal(unitsToUsd(100_000n, 6), 0.1);
});
