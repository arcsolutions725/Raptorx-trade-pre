// The reconcile job: finding a wallet's transactions from its nonce, and
// pairing them with what the user was asked to sign.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/reconcile.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256 } from "viem";
import { blockBefore, sentTransactions } from "./sentTransactions.ts";

process.env.ZEROX_API_KEY ??= "test-key";
process.env.DATABASE_URL ??= "postgresql://u:p@127.0.0.1:1/none_test";
process.env.RAPTORX_ENV ??= "staging";
const { pairTransactions } = await import("./reconcile.ts");

const WALLET = "0x27b172cb6fd4f1c2a1d0e9b5c3a4f8e2d1c0fe41";
const OTHER = "0x1111111111111111111111111111111111111111";

/** A chain with `perSecond` blocks a second; `sent`: block -> transactions by WALLET. */
function fakeChain({ height, perSecond, startTs = 1_000_000, sent = {}, offset = 0 }) {
  const calls = { header: 0, nonce: 0, blocks: 0 };
  const ts = (n) => startTs + Math.floor(Number(n) / perSecond);
  const make = (n, i) => ({ hash: `0x${n}${i}`, from: i === 0 ? WALLET : WALLET.toUpperCase().replace("0X", "0x"), to: OTHER, input: "0x", value: BigInt(1), blockNumber: BigInt(n) });
  return {
    calls,
    ts,
    latest: async () => ({ number: BigInt(height), timestamp: ts(height) }),
    header: async (n) => {
      calls.header++;
      assert.ok(n >= BigInt(0) && n <= BigInt(height));
      return { number: n, timestamp: ts(n) };
    },
    nonceAt: async (_w, n) => {
      calls.nonce++;
      return offset + Object.entries(sent).reduce((sum, [b, count]) => sum + (Number(b) <= Number(n) ? count : 0), 0);
    },
    transactions: async (n) => {
      calls.blocks++;
      const mine = Array.from({ length: sent[Number(n)] ?? 0 }, (_, i) => make(n, i));
      return [{ ...make(n, 9), from: OTHER }, ...mine];
    },
  };
}

test("finds the last block before a moment, whatever the block time", async () => {
  for (const perSecond of [0.5, 1, 5, 10]) {
    const chain = fakeChain({ height: 500_000, perSecond });
    for (const back of [1, 60, 3_600, 24 * 3_600]) {
      const ts = chain.ts(500_000) - back;
      if (ts <= chain.ts(0)) continue;
      const n = await blockBefore(chain, ts);
      assert.ok(chain.ts(n) < ts, `${perSecond}/s, ${back}s back`);
      assert.ok(chain.ts(n + BigInt(1)) >= ts, `${perSecond}/s, ${back}s back`);
    }
    assert.ok(chain.calls.header < 4 * 45, `too many reads: ${chain.calls.header}`);
    assert.equal(await blockBefore(chain, chain.ts(500_000) + 10), BigInt(500_000)); // in the future
  }
  const young = fakeChain({ height: 100, perSecond: 1 });
  assert.equal(await blockBefore(young, young.ts(0)), BigInt(0)); // before the chain began
});

test("finds every transaction of a wallet and only its own, oldest first", async () => {
  const sent = { 1_003: 1, 4_000: 2, 4_001: 1, 8_999: 1 };
  const chain = fakeChain({ height: 20_000, perSecond: 5, sent, offset: 7 });
  const all = await sentTransactions(chain, WALLET, BigInt(1_000), BigInt(10_000), 25);
  assert.deepEqual(all.transactions.map((t) => Number(t.blockNumber)), [1_003, 4_000, 4_000, 4_001, 8_999]);
  assert.equal(all.complete, true);
  assert.ok(all.transactions.every((t) => t.from.toLowerCase() === WALLET));
  // The start block itself isn't included, the end block is.
  const part = await sentTransactions(chain, WALLET, BigInt(1_003), BigInt(4_000), 25);
  assert.deepEqual(part.transactions.map((t) => Number(t.blockNumber)), [4_000, 4_000]);
});

test("a wallet that sent nothing costs two reads", async () => {
  const chain = fakeChain({ height: 20_000, perSecond: 5, offset: 3 });
  const r = await sentTransactions(chain, WALLET, BigInt(1), BigInt(20_000), 25);
  assert.deepEqual(r, { transactions: [], complete: true });
  assert.deepEqual(chain.calls, { header: 0, nonce: 2, blocks: 0 });
});

test("a very busy wallet is cut off and reported", async () => {
  const chain = fakeChain({ height: 1_000, perSecond: 5, sent: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [i * 10 + 5, 1])) });
  const r = await sentTransactions(chain, WALLET, BigInt(0), BigInt(1_000), 25);
  assert.equal(r.transactions.length, 25);
  assert.equal(r.complete, false);
});

test("a nonce raised without a transaction (EIP-7702) is skipped", async () => {
  const chain = fakeChain({ height: 1_000, perSecond: 5, sent: { 500: 1 } });
  chain.transactions = async () => [];
  assert.deepEqual(await sentTransactions(chain, WALLET, BigInt(0), BigInt(1_000), 25), { transactions: [], complete: true });
});

const HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const quote = (id, data, at, over = {}) => ({
  id,
  userId: "u1",
  walletAddress: WALLET,
  side: "BUY",
  tokenAddress: OTHER,
  payTokenAddress: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
  txTo: HOLDER,
  txDataHash: keccak256(data),
  txValue: "5",
  createdAt: new Date(at),
  ...over,
});
const send = (id, at, over = {}) => ({ id, userId: "u1", walletAddress: WALLET, txTo: OTHER, txDataHash: keccak256("0x"), txValue: "9", createdAt: new Date(at), ...over });
const tx = (hash, over = {}) => ({ hash, from: WALLET, to: HOLDER, input: "0xaa", value: BigInt(5), chainId: 8453, blockNumber: BigInt(1), ...over });

test("pairs each transaction with the one quote or withdrawal it matches", () => {
  const found = pairTransactions(
    [tx("0x1", { input: "0xbb" }), tx("0x2", { to: OTHER, input: "0x", value: BigInt(9) }), tx("0x3", { input: "0xcc" })],
    [quote("q1", "0xaa", 1), quote("q2", "0xbb", 2)],
    [send("w1", 3)],
  );
  assert.deepEqual(found, [
    { kind: "swap", id: "q2", userId: "u1", txHash: "0x1" },
    { kind: "withdrawal", id: "w1", userId: "u1", txHash: "0x2" },
  ]);
});

test("one transaction is never used twice, and the same send prepared twice pairs in order", () => {
  const one = tx("0x1", { to: OTHER, input: "0x", value: BigInt(9) });
  assert.deepEqual(pairTransactions([one], [], [send("late", 2), send("early", 1)]).map((f) => f.id), ["early"]);
  assert.deepEqual(
    pairTransactions([one, { ...one, hash: "0x2" }], [], [send("late", 2), send("early", 1)]).map((f) => [f.id, f.txHash]),
    [["early", "0x1"], ["late", "0x2"]],
  );
});

test("another wallet's, changed or other-chain transactions are ignored", () => {
  const rows = [quote("q1", "0xaa", 1)];
  for (const bad of [{ from: OTHER }, { input: "0xab" }, { value: BigInt(6) }, { to: OTHER }, { to: null }, { chainId: 1 }]) {
    assert.deepEqual(pairTransactions([tx("0x1", bad)], rows, []), [], JSON.stringify(Object.keys(bad)));
  }
});
