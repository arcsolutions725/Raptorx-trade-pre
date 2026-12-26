// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/crypto.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptSignature, encryptSignature } from "./crypto.ts";

process.env.LIMIT_ORDER_SECRET = "test-limit-order-secret";

test("signatures round-trip through encryption", () => {
  const signature = `0x${"ab".repeat(65)}`;
  const stored = encryptSignature(signature);
  assert.equal(stored.startsWith("enc:v1:"), true);
  assert.equal(decryptSignature(stored), signature);
});

test("legacy plaintext signatures still decrypt", () => {
  const signature = `0x${"cd".repeat(65)}`;
  assert.equal(decryptSignature(signature), signature);
});
