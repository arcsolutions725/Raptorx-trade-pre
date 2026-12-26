// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/eligibility.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { assessLimitEligibility } from "./eligibility.ts";

const base = {
  chainId: 8453,
  tokenAddress: "0x1111111111111111111111111111111111111111",
  tokenSymbol: "AAA",
  tokenDecimals: 18,
  priceUsd: 1,
  priceQuote: 1,
  quoteUsd: 1,
  circulatingMarketCap: 1_000_000,
  fdv: 2_000_000,
  circulatingSupply: 1_000_000,
  liquidityUsd: 100_000,
  valuation: "circulating",
  source: "dexscreener",
  observedAt: new Date().toISOString(),
  pairAddress: "0xpair",
  blockNumber: "1",
  blockTimestamp: Math.floor(Date.now() / 1000),
  secondPriceUsd: 1.01,
  supplyDefinition: "circulating",
  sourceAgeMs: 10,
  poolCount: 2,
  totalSupply: "1000000",
  supplyStable: true,
};

test("FDV alone never enables a cap order", () => {
  const result = assessLimitEligibility({ ...base, circulatingMarketCap: null, circulatingSupply: null, valuation: "fdv" }, "cap");
  assert.equal(result.capOrders, false);
  assert.equal(result.priceOrders, true);
});

test("a stale snapshot pauses price and cap orders", () => {
  const result = assessLimitEligibility({ ...base, sourceAgeMs: 120_000 }, "price");
  assert.equal(result.priceOrders, false);
});

test("an unstable supply pauses orders", () => {
  const result = assessLimitEligibility({ ...base, supplyStable: false }, "price");
  assert.equal(result.priceOrders, false);
});
