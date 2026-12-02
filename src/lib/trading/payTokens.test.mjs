// Pay tokens: ETH, USDC and WETH can pay for a buy and be received from a sell; none of them is ever the
// traded token. A WETH trade is checked on chain like a USDC one (ERC-20 Transfer logs).
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/payTokens.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, pad, toHex } from "viem";
import {
  NATIVE_ETH_ADDRESS,
  PAY_TOKENS,
  PAY_TOKEN_MESSAGE,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  findPayToken,
  swapQuoteRequestSchema,
  swapRequestSchema,
} from "../contracts/trading.ts";
import { TRANSFER_TOPIC, tradedAmounts } from "./verify.ts";

const TOKEN = "0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf"; // VVV
const OTHER = "0x940181a94a35a4569e4529a3cdfb74e38fd98631"; // AERO
const WALLET = "0x27b172cb6fd4f1c2a1d0e9b5c3a4f8e2d1c0fe41";
const ROUTER = "0x0000000000001ff3684f28c67538d4d072c22734";
const POOL = "0x1111111111111111111111111111111111111111";
const DATA = "0x2213bc0b" + "ab".repeat(64);

const req = (over = {}) => ({ side: "buy", token: TOKEN, payToken: WETH_BASE_ADDRESS, amount: "1000000000000000", ...over });
const fieldErrors = (r) => Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));

test("pay tokens are ETH, USDC and WETH, in that menu order", () => {
  assert.deepEqual(Object.keys(PAY_TOKENS), ["ETH", "USDC", "WETH"]);
  assert.equal(PAY_TOKENS.WETH.address, WETH_BASE_ADDRESS);
  assert.equal(PAY_TOKENS.WETH.decimals, 18);
  assert.equal(findPayToken(WETH_BASE_ADDRESS.toLowerCase())?.symbol, "WETH");
  assert.equal(findPayToken(WETH_BASE_ADDRESS.toUpperCase().replace("0X", "0x"))?.symbol, "WETH");
  assert.equal(findPayToken(TOKEN), undefined);
});

test("WETH can pay for a buy and be received from a sell (price and quote requests)", () => {
  for (const schema of [swapRequestSchema, swapQuoteRequestSchema]) {
    for (const payToken of [NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS, WETH_BASE_ADDRESS.toLowerCase()]) {
      for (const side of ["buy", "sell"]) {
        const r = schema.safeParse(req({ side, payToken }));
        assert.ok(r.success, `${side} with ${payToken}: ${r.success ? "" : JSON.stringify(fieldErrors(r))}`);
      }
    }
  }
});

test("any other pay token is refused with the three-coin message", () => {
  const r = swapRequestSchema.safeParse(req({ payToken: OTHER }));
  assert.equal(r.success, false);
  assert.equal(fieldErrors(r).payToken, PAY_TOKEN_MESSAGE);
  assert.equal(PAY_TOKEN_MESSAGE, "Pay with ETH, USDC or WETH");
});

test("ETH, USDC and WETH are never the traded token (no wrapping or ETH-USDC swaps here)", () => {
  for (const token of [NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS, WETH_BASE_ADDRESS.toLowerCase()]) {
    for (const payToken of [NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS]) {
      const r = swapRequestSchema.safeParse(req({ token, payToken }));
      assert.equal(r.success, false, `${token} paid with ${payToken} must be refused`);
      assert.equal(fieldErrors(r).token, "Choose a token other than ETH, WETH or USDC");
    }
  }
});

/* ---------- on-chain amounts for WETH trades ---------- */

const quote = (over = {}) => ({
  walletAddress: WALLET,
  side: "BUY",
  tokenAddress: TOKEN,
  payTokenAddress: WETH_BASE_ADDRESS.toLowerCase(),
  payIsNative: false,
  sellAmountRaw: "500",
  minBuyAmountRaw: "990",
  buyAmountRaw: "1000",
  txTo: ROUTER,
  txDataHash: keccak256(DATA),
  txValue: "0",
  ...over,
});
const tx = { from: WALLET, to: ROUTER, input: DATA, value: BigInt(0), chainId: 8453 };
const transfer = (token, from, to, value) => ({ address: token, topics: [TRANSFER_TOPIC, pad(from), pad(to)], data: toHex(BigInt(value), { size: 32 }) });
const receipt = (logs) => ({ status: "success", blockNumber: BigInt(1), logs });

test("buy paid with WETH: WETH out and tokens in come from the Transfer logs", () => {
  const r = tradedAmounts(quote(), tx, receipt([transfer(WETH_BASE_ADDRESS, WALLET, POOL, 500), transfer(TOKEN, POOL, WALLET, 1000)]));
  assert.deepEqual(r, { ok: true, tokenAmountRaw: BigInt(1000), payAmountRaw: BigInt(500), payAmountSource: "logs", capped: false });
});

test("buy paid with WETH: no WETH sent means no trade", () => {
  const r = tradedAmounts(quote(), tx, receipt([transfer(TOKEN, POOL, WALLET, 1000)]));
  assert.deepEqual(r, { ok: false, reason: "no payment sent" });
});

test("sell for WETH: tokens out and WETH in come from the Transfer logs, capped at 105% of the quote", () => {
  const sell = quote({ side: "SELL", sellAmountRaw: "1000", minBuyAmountRaw: "490", buyAmountRaw: "500" });
  const ok = tradedAmounts(sell, tx, receipt([transfer(TOKEN, WALLET, POOL, 1000), transfer(WETH_BASE_ADDRESS, POOL, WALLET, 510)]));
  assert.deepEqual(ok, { ok: true, tokenAmountRaw: BigInt(1000), payAmountRaw: BigInt(510), payAmountSource: "logs", capped: false });
  const inflated = tradedAmounts(sell, tx, receipt([transfer(TOKEN, WALLET, POOL, 1000), transfer(WETH_BASE_ADDRESS, POOL, WALLET, 999)]));
  assert.deepEqual(inflated, { ok: true, tokenAmountRaw: BigInt(1000), payAmountRaw: BigInt(500), payAmountSource: "quote", capped: true });
});
