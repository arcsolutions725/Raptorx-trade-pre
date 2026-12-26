// Run: node --import ./scripts/test-hooks.mjs --test src/lib/limitOrders/flags.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { currentFeeBps, limitOrdersEnabled, walletInCanary } from "./flags.ts";

test("limit orders stay on unless explicitly disabled", () => {
  delete process.env.LIMIT_ORDERS_ENABLED;
  assert.equal(limitOrdersEnabled(), true);
  process.env.LIMIT_ORDERS_ENABLED = "false";
  assert.equal(limitOrdersEnabled(), false);
  delete process.env.LIMIT_ORDERS_ENABLED;
});

test("a canary list restricts wallets", () => {
  delete process.env.LIMIT_ORDERS_CANARY_WALLETS;
  assert.equal(walletInCanary("0xabc"), true);
  process.env.LIMIT_ORDERS_CANARY_WALLETS = "0x1111111111111111111111111111111111111111";
  assert.equal(walletInCanary("0x1111111111111111111111111111111111111111"), true);
  assert.equal(walletInCanary("0x2222222222222222222222222222222222222222"), false);
  delete process.env.LIMIT_ORDERS_CANARY_WALLETS;
});

test("fee ceiling uses the configured swap fee", () => {
  process.env.SWAP_FEE_BPS = "100";
  process.env.SWAP_FEE_RECIPIENT = "0x1111111111111111111111111111111111111111";
  assert.equal(currentFeeBps(), 100);
  delete process.env.SWAP_FEE_BPS;
  delete process.env.SWAP_FEE_RECIPIENT;
});
