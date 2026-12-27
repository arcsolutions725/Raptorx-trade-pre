// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/typedData.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashTypedData } from "viem";
import { limitOrderTypedData, limitOrderTypedDataForSigning } from "./typedData.ts";

const message = {
  wallet: "0x1111111111111111111111111111111111111111",
  chainId: 8453,
  token: "0x2222222222222222222222222222222222222222",
  quote: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  side: "buy",
  mode: "price",
  inputRaw: "1000000",
  target: "0.41",
  priceGuard: "0.41",
  minOutRaw: "2439024",
  recipient: "0x1111111111111111111111111111111111111111",
  feeCeilingBps: "100",
  executor: "raptorx-limit-executor",
  expiry: "1790000000",
  nonce: "1790000001",
};

test("Privy signing payload serializes without BigInt", () => {
  const typed = limitOrderTypedDataForSigning(message);
  assert.equal(typeof typed.message.chainId, "string");
  assert.equal(typeof typed.message.inputRaw, "string");
  JSON.stringify(typed);
});

test("string uint256 fields hash the same as BigInt fields", () => {
  const verified = limitOrderTypedData(message);
  const signed = limitOrderTypedDataForSigning(message);
  assert.equal(hashTypedData(verified), hashTypedData(signed));
});
