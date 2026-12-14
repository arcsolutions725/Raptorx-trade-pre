// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { convertFee, CONVERT_MIN_USD, CONVERT_FEE_LABEL } = await import("./fee.ts");

test("$2 + 0.1%, as Relay basis points of the input", () => {
  assert.deepEqual(convertFee(10), { feeUsd: 2.01, bps: "2010" });
  assert.deepEqual(convertFee(1000), { feeUsd: 3, bps: "30" });
  assert.deepEqual(convertFee(100_000), { feeUsd: 102, bps: "10.2" });
  // rounded up to hundredths of a bp, never down
  const f = convertFee(24.98245);
  assert.equal(f.bps, "810.57");
  assert.ok((Number(f.bps) / 10_000) * 24.98245 >= 2 + 24.98245 * 0.001);
  assert.equal(CONVERT_FEE_LABEL, "$2 + 0.1%");
});

test("nothing under the minimum", () => {
  assert.equal(CONVERT_MIN_USD, 10);
  assert.doesNotThrow(() => convertFee(9.99), "10 USDT priced at $9.99 still converts");
  assert.throws(() => convertFee(9.49), RangeError);
  assert.throws(() => convertFee(Number.NaN), RangeError);
});
