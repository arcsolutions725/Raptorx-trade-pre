// Swap confirmation rules: a trade is recorded only for the exact quoted
// transaction, and amounts come from on-chain logs.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/verify.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, pad, toHex } from "viem";
import { TRANSFER_TOPIC, matchTransaction, netTransfer, tradedAmounts } from "./verify.ts";

const WALLET = "0x27b172cb6fd4f1c2a1d0e9b5c3a4f8e2d1c0fe41";
const OTHER = "0x1111111111111111111111111111111111111111";
const ROUTER = "0x0000000000001ff3684f28c67538d4d072c22734";
const TOKEN = "0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ETH = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const DATA = "0x2213bc0b" + "ab".repeat(64);

const quote = (over = {}) => ({
  walletAddress: WALLET,
  side: "BUY",
  tokenAddress: TOKEN,
  payTokenAddress: ETH,
  payIsNative: true,
  sellAmountRaw: "500",
  minBuyAmountRaw: "990",
  buyAmountRaw: "1000",
  txTo: ROUTER,
  txDataHash: keccak256(DATA),
  txValue: "500",
  ...over,
});
const tx = (over = {}) => ({ from: WALLET, to: ROUTER, input: DATA, value: BigInt(500), chainId: 8453, ...over });
const transfer = (token, from, to, value) => ({
  address: token,
  topics: [TRANSFER_TOPIC, pad(from), pad(to)],
  data: toHex(BigInt(value), { size: 32 }),
});
const receipt = (logs) => ({ status: "success", blockNumber: BigInt(1), logs });

test("matches only the exact quoted transaction", () => {
  assert.deepEqual(matchTransaction(quote(), tx()), { ok: true });
  // Checksummed addresses compare equal.
  assert.deepEqual(matchTransaction(quote(), tx({ from: WALLET.toUpperCase().replace("0X", "0x") })), { ok: true });
});

test("rejects another sender, contract, calldata, value or chain", () => {
  assert.equal(matchTransaction(quote(), tx({ from: OTHER })).ok, false);
  assert.equal(matchTransaction(quote(), tx({ to: OTHER })).ok, false);
  assert.equal(matchTransaction(quote(), tx({ to: null })).ok, false);
  assert.equal(matchTransaction(quote(), tx({ input: DATA + "00" })).ok, false);
  assert.equal(matchTransaction(quote(), tx({ value: BigInt(501) })).ok, false);
  assert.equal(matchTransaction(quote(), tx({ chainId: 1 })).ok, false);
});

test("netTransfer counts only the token's ERC-20 transfers to/from the wallet", () => {
  const logs = [
    transfer(TOKEN, OTHER, WALLET, 700),
    transfer(TOKEN, WALLET, OTHER, 200),
    transfer(USDC, OTHER, WALLET, 999), // other token
    transfer(TOKEN, OTHER, OTHER, 5_000), // not the wallet
    { ...transfer(TOKEN, OTHER, WALLET, 1), topics: [TRANSFER_TOPIC, pad(OTHER), pad(WALLET), pad("0x01")] }, // ERC-721 shape
    { ...transfer(TOKEN, OTHER, WALLET, 1), topics: ["0x" + "00".repeat(32), pad(OTHER), pad(WALLET)] }, // other event
  ];
  assert.equal(netTransfer(logs, TOKEN, WALLET), BigInt(500));
  assert.equal(netTransfer(logs, TOKEN.toUpperCase().replace("0X", "0x"), WALLET), BigInt(500));
});

test("buy with ETH: tokens from logs, ETH from the tx value", () => {
  const r = tradedAmounts(quote(), tx(), receipt([transfer(TOKEN, ROUTER, WALLET, 1000)]));
  assert.deepEqual(r, { ok: true, tokenAmountRaw: BigInt(1000), payAmountRaw: BigInt(500), payAmountSource: "value", capped: false });
});

test("buy with USDC: USDC spent from logs", () => {
  const q = quote({ payTokenAddress: USDC, payIsNative: false, txValue: "0", sellAmountRaw: "25" });
  const r = tradedAmounts(q, tx({ value: BigInt(0) }), receipt([transfer(USDC, WALLET, ROUTER, 25), transfer(TOKEN, ROUTER, WALLET, 1000)]));
  assert.deepEqual(r, { ok: true, tokenAmountRaw: BigInt(1000), payAmountRaw: BigInt(25), payAmountSource: "logs", capped: false });
});

test("sell for USDC: tokens out and USDC in from logs", () => {
  const q = quote({ side: "SELL", payTokenAddress: USDC, payIsNative: false, txValue: "0", sellAmountRaw: "300", buyAmountRaw: "40", minBuyAmountRaw: "39" });
  const r = tradedAmounts(q, tx({ value: BigInt(0) }), receipt([transfer(TOKEN, WALLET, ROUTER, 300), transfer(USDC, ROUTER, WALLET, 41)]));
  assert.deepEqual(r, { ok: true, tokenAmountRaw: BigInt(300), payAmountRaw: BigInt(41), payAmountSource: "logs", capped: false });
});

test("sell for ETH: uses the balance change when plausible, else the guaranteed minimum", () => {
  const q = quote({ side: "SELL", txValue: "0" });
  const logs = [transfer(TOKEN, WALLET, ROUTER, 300)];
  assert.equal(tradedAmounts(q, tx({ value: BigInt(0) }), receipt(logs), BigInt(995)).payAmountRaw, BigInt(995));
  const low = tradedAmounts(q, tx({ value: BigInt(0) }), receipt(logs), BigInt(10)); // other activity in the block
  assert.equal(low.payAmountRaw, BigInt(990));
  assert.equal(low.payAmountSource, "minimum");
  const high = tradedAmounts(q, tx({ value: BigInt(0) }), receipt(logs), BigInt(1_000_000));
  assert.equal(high.payAmountRaw, BigInt(990));
  assert.equal(tradedAmounts(q, tx({ value: BigInt(0) }), receipt(logs), null).payAmountSource, "minimum");
});

test("a successful tx where no tokens moved is not a trade", () => {
  assert.equal(tradedAmounts(quote(), tx(), receipt([])).ok, false);
  const q = quote({ side: "SELL", txValue: "0" });
  assert.equal(tradedAmounts(q, tx({ value: BigInt(0) }), receipt([transfer(TOKEN, OTHER, WALLET, 5)])).ok, false);
});

test("a malicious token can't inflate value: amounts are capped at the quote and flagged", () => {
  // Sell for USDC where the token's own code sends $10k extra USDC to the seller.
  const sell = quote({ side: "SELL", payTokenAddress: USDC, payIsNative: false, txValue: "0", sellAmountRaw: "300", buyAmountRaw: "40", minBuyAmountRaw: "39" });
  const r1 = tradedAmounts(sell, tx({ value: BigInt(0) }), receipt([transfer(TOKEN, WALLET, ROUTER, 300), transfer(USDC, ROUTER, WALLET, 40), transfer(USDC, TOKEN, WALLET, 10_000_000_000)]));
  assert.equal(r1.payAmountRaw, BigInt(40));
  assert.equal(r1.payAmountSource, "quote");
  assert.equal(r1.capped, true);
  // The token pulls extra tokens from the wallet during the sell.
  const r2 = tradedAmounts(sell, tx({ value: BigInt(0) }), receipt([transfer(TOKEN, WALLET, ROUTER, 300), transfer(TOKEN, WALLET, OTHER, 9_999), transfer(USDC, ROUTER, WALLET, 40)]));
  assert.equal(r2.tokenAmountRaw, BigInt(300));
  assert.equal(r2.capped, true);
  // Buy with USDC where extra USDC is pulled from the wallet.
  const buy = quote({ payTokenAddress: USDC, payIsNative: false, txValue: "0", sellAmountRaw: "25" });
  const r3 = tradedAmounts(buy, tx({ value: BigInt(0) }), receipt([transfer(USDC, WALLET, ROUTER, 25), transfer(USDC, WALLET, TOKEN, 5_000), transfer(TOKEN, ROUTER, WALLET, 1000)]));
  assert.equal(r3.payAmountRaw, BigInt(25));
  assert.equal(r3.capped, true);
  // Buy where far more tokens arrive than quoted.
  const r4 = tradedAmounts(quote(), tx(), receipt([transfer(TOKEN, ROUTER, WALLET, 1_000_000)]));
  assert.equal(r4.tokenAmountRaw, BigInt(1000));
  assert.equal(r4.capped, true);
  // Normal positive slippage (under 5%) is kept as is.
  const r5 = tradedAmounts(quote(), tx(), receipt([transfer(TOKEN, ROUTER, WALLET, 1040)]));
  assert.equal(r5.tokenAmountRaw, BigInt(1040));
  assert.equal(r5.capped, false);
});
