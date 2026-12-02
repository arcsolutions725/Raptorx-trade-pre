// Run with: npm test
// Market data from DexScreener: the batch endpoint gives one pool per token (not always the deepest),
// so a token whose pool there is small is looked up again with all its pools.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.RAPTORX_ENV ??= "test";
const { getMarkets, marketFromPools } = await import("./market.ts");

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const WETH = "0x4200000000000000000000000000000000000006";
const pool = (base, quote, liq, price, extra = {}) => ({
  pairAddress: "0x" + Math.random().toString(16).slice(2).padEnd(40, "0").slice(0, 40),
  baseToken: { address: base, symbol: "T" },
  quoteToken: { address: quote, symbol: "Q" },
  liquidity: { usd: liq },
  priceUsd: String(price),
  priceChange: { h24: 1.5 },
  ...extra,
});
const addr = (n) => "0x" + n.toString(16).padStart(40, "0");

/** Stubs fetch: `batch` answers tokens/v1 (per token), `pools` answers token-pairs/v1. */
function stubDexScreener({ batch = {}, pools = {}, poolsFail = false }) {
  const calls = { batch: 0, pools: [] };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.includes("/tokens/v1/base/")) {
      calls.batch++;
      const list = u.split("/tokens/v1/base/")[1].split(",");
      return json(list.flatMap((a) => batch[a] ?? []));
    }
    if (u.includes("/token-pairs/v1/base/")) {
      const a = u.split("/token-pairs/v1/base/")[1];
      calls.pools.push(a);
      if (poolsFail) return { ok: false, status: 429, json: async () => ({}) };
      return json(pools[a] ?? []);
    }
    throw new Error("unexpected fetch " + u);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

test("pools: liquidity sums the pools where the token is the base; price from the deepest", () => {
  const T = addr(0xa1);
  const OLD = addr(0xa2);
  const m = marketFromPools(T, [
    pool(T, USDC, 4191, 0.401, { pairCreatedAt: Date.UTC(2026, 9, 22) }),
    pool(T, WETH, 2467244, 0.399),
    pool(T, USDC, 949455, 0.3995),
    pool(OLD, T, 169831, 0.398), // the token is the quote here: this pool prices the other token
  ]);
  assert.equal(m.liquidityUsd, 4191 + 2467244 + 949455);
  assert.equal(m.priceUsd, 0.399);
  assert.equal(m.answered, true);
  assert.equal(m.pairCreatedAt?.toISOString().slice(0, 10), "2026-10-22");
});

test("pools: no pool with the token as the base is no market (not an outage)", () => {
  const m = marketFromPools(addr(0xb1), [pool(addr(0xb2), addr(0xb1), 50_000, 1)]);
  assert.equal(m.priceUsd, null);
  assert.equal(m.liquidityUsd, null);
  assert.equal(m.answered, true);
});

test("a busy token whose batch pool is small is looked up with all its pools (no false 'under $10k')", async () => {
  const T = addr(0xc1); // like the new AERO: batch gives a $4k side pool, main pools hold millions
  const D = addr(0xc2); // deep pool in the batch: no second request
  const S = addr(0xc3); // no market at all (airdropped junk): no second request
  const { calls, restore } = stubDexScreener({
    batch: { [T]: [pool(T, USDC, 4191, 0.401)], [D]: [pool(D, WETH, 600_000, 2)] },
    pools: { [T]: [pool(T, USDC, 4191, 0.401), pool(T, WETH, 2_467_244, 0.399), pool(T, USDC, 949_455, 0.3995)] },
  });
  try {
    const m = await getMarkets([T, D, S]);
    assert.equal(calls.batch, 1);
    assert.deepEqual(calls.pools, [T]);
    assert.equal(m.get(T).liquidityUsd, 4191 + 2_467_244 + 949_455);
    assert.equal(m.get(T).priceUsd, 0.399);
    assert.equal(m.get(D).liquidityUsd, 600_000);
    assert.equal(m.get(S).priceUsd, null);
  } finally {
    restore();
  }
});

test("a truly small token stays small after the full lookup", async () => {
  const T = addr(0xd1);
  const { restore } = stubDexScreener({
    batch: { [T]: [pool(T, WETH, 3000, 0.01)] },
    pools: { [T]: [pool(T, WETH, 3000, 0.01), pool(T, USDC, 1500, 0.0101)] },
  });
  try {
    assert.equal((await getMarkets([T])).get(T).liquidityUsd, 4500);
  } finally {
    restore();
  }
});

test("the full lookup failing keeps the batch answer", async () => {
  const T = addr(0xe1);
  const { calls, restore } = stubDexScreener({ batch: { [T]: [pool(T, USDC, 4191, 0.401)] }, poolsFail: true });
  try {
    const m = (await getMarkets([T])).get(T);
    assert.equal(calls.pools.length, 1);
    assert.equal(m.liquidityUsd, 4191);
    assert.equal(m.priceUsd, 0.401);
  } finally {
    restore();
  }
});

test("at most 8 full lookups per call, in the callers' order", async () => {
  const list = Array.from({ length: 12 }, (_, i) => addr(0xf00 + i));
  const batch = Object.fromEntries(list.map((a) => [a, [pool(a, WETH, 5000, 1)]]));
  const { calls, restore } = stubDexScreener({ batch });
  try {
    await getMarkets(list);
    assert.deepEqual(calls.pools, list.slice(0, 8));
  } finally {
    restore();
  }
});
