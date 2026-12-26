// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/fillRules.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { requiredMinOut, reservedCovers, routeMeetsLimit } from "./fillRules.ts";

test("a one-unit shortfall fails the limit", () => {
  const need = requiredMinOut({
    side: "buy",
    inputRaw: 100_000_000n,
    inputDecimals: 6,
    outputDecimals: 18,
    signedGuard: "0.005",
    signedMinOut: 20_000n * 10n ** 18n,
    liveGuard: null,
  });
  assert.equal(need.minOut, 20_000n * 10n ** 18n);
  assert.equal(routeMeetsLimit(need.minOut, need.minOut), true);
  assert.equal(routeMeetsLimit(need.minOut - 1n, need.minOut), false);
});

test("a supply rise tightens a cap buy", () => {
  const need = requiredMinOut({
    side: "buy",
    inputRaw: 100_000_000n,
    inputDecimals: 6,
    outputDecimals: 18,
    signedGuard: "0.005",
    signedMinOut: 20_000n * 10n ** 18n,
    liveGuard: "0.004",
  });
  assert.equal(need.guard, "0.004");
  assert.equal(need.minOut, 25_000n * 10n ** 18n);
});

test("a live sell floor raises the required quote out", () => {
  const need = requiredMinOut({
    side: "sell",
    inputRaw: 10_000n * 10n ** 18n,
    inputDecimals: 18,
    outputDecimals: 6,
    signedGuard: "0.008",
    signedMinOut: 80_000_000n,
    liveGuard: "0.009",
  });
  assert.equal(need.guard, "0.009");
  assert.equal(need.minOut, 90_000_000n);
});

test("an 8-decimal one-unit shortfall fails", () => {
  const need = requiredMinOut({
    side: "buy",
    inputRaw: 100_000_000n,
    inputDecimals: 6,
    outputDecimals: 8,
    signedGuard: "0.005",
    signedMinOut: 20_000n * 10n ** 8n,
    liveGuard: null,
  });
  assert.equal(routeMeetsLimit(need.minOut - 1n, need.minOut), false);
});

test("open orders cannot reserve more than the wallet holds", () => {
  assert.equal(reservedCovers(300n, 200n, 100n), true);
  assert.equal(reservedCovers(300n, 200n, 101n), false);
});
