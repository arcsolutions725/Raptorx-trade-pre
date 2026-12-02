// Privy webhook: only correctly signed, recent messages count, and only types
// and wallet addresses are kept (no emails, phone numbers or keys).
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/privyWebhook.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readWebhookHeaders, toSecurityEvent, verifyWebhook } from "./privyWebhook.ts";

const raw = randomBytes(24);
const SECRET = `whsec_${raw.toString("base64")}`;
const NOW = 1_800_000_000_000;
const body = JSON.stringify({ type: "wallet.private_key_export", user_id: "did:privy:abc123", wallet_address: "0x" + "AB".repeat(20) });
const sign = (b = body, { id = "msg_1", ts = NOW / 1000, key = raw } = {}) => ({
  id,
  timestamp: String(ts),
  signature: "v1," + createHmac("sha256", key).update(`${id}.${ts}.${b}`).digest("base64"),
});

test("a correctly signed message is accepted, with or without the whsec_ prefix", () => {
  assert.equal(verifyWebhook(SECRET, sign(), body, NOW), true);
  assert.equal(verifyWebhook(raw.toString("base64"), sign(), body, NOW), true);
  // Two signatures while the secret rotates.
  const h = sign();
  assert.equal(verifyWebhook(SECRET, { ...h, signature: `v1,${Buffer.alloc(32).toString("base64")} ${h.signature}` }, body, NOW), true);
});

test("matches Svix's published test vector", () => {
  assert.equal(
    verifyWebhook(
      "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      { id: "msg_p5jXN8AQM9LWM0D4loKWxJek", timestamp: "1614265330", signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" },
      '{"test": 2432232314}',
      1614265330_000,
    ),
    true,
  );
});

test("changed body, id, time, secret or signature is refused", () => {
  const h = sign();
  assert.equal(verifyWebhook(SECRET, h, body + " ", NOW), false);
  assert.equal(verifyWebhook(SECRET, h, body.replace("abc123", "evil12"), NOW), false);
  assert.equal(verifyWebhook(SECRET, { ...h, id: "msg_2" }, body, NOW), false);
  assert.equal(verifyWebhook(SECRET, { ...h, timestamp: String(NOW / 1000 + 1) }, body, NOW), false);
  assert.equal(verifyWebhook(`whsec_${randomBytes(24).toString("base64")}`, h, body, NOW), false);
  for (const signature of ["", "v1,", "v1", "v2," + h.signature.slice(3), h.signature.slice(3), "v1,AAAA"]) {
    assert.equal(verifyWebhook(SECRET, { ...h, signature }, body, NOW), false, signature);
  }
});

test("an empty or tiny secret never verifies anything", () => {
  for (const s of ["", "whsec_", "whsec_AAAA", "   "]) {
    const key = Buffer.from(s.trim().replace(/^whsec_/, ""), "base64");
    assert.equal(verifyWebhook(s, sign(body, { key }), body, NOW), false, JSON.stringify(s));
  }
});

test("old and future messages are refused (replay)", () => {
  for (const [offset, ok] of [[-301, false], [-299, true], [299, true], [301, false]]) {
    assert.equal(verifyWebhook(SECRET, sign(body, { ts: NOW / 1000 + offset }), body, NOW), ok, String(offset));
  }
  for (const timestamp of ["", "abc", "1e9", "-1"]) assert.equal(verifyWebhook(SECRET, { ...sign(), timestamp }, body, NOW), false);
});

test("all three headers are needed", () => {
  const all = { "svix-id": "a", "svix-timestamp": "1", "svix-signature": "v1,x" };
  assert.ok(readWebhookHeaders((n) => all[n] ?? null));
  for (const k of Object.keys(all)) assert.equal(readWebhookHeaders((n) => (n === k ? null : all[n])), null);
});

test("a key export becomes a security event", () => {
  assert.deepEqual(toSecurityEvent(JSON.parse(body)), {
    type: "privy:wallet.private_key_export",
    privyId: "did:privy:abc123",
    address: "0x" + "ab".repeat(20),
    walletsChanged: false,
  });
});

test("linked accounts: wallet addresses are kept, emails and phones never", () => {
  const user = { id: "did:privy:abc123", linked_accounts: [{ type: "email", address: "someone@example.com" }] };
  const linked = (account) => toSecurityEvent({ type: "user.linked_account", user, account });
  assert.equal(linked({ type: "wallet", address: "0x" + "CD".repeat(20) }).address, "0x" + "cd".repeat(20));
  assert.equal(linked({ type: "wallet", address: "0x" + "CD".repeat(20) }).walletsChanged, true);
  for (const account of [
    { type: "email", address: "someone@example.com" },
    { type: "phone", phoneNumber: "+15555550100", address: "+15555550100" },
    { type: "google_oauth", email: "someone@example.com" },
    { type: "email", address: "0x" + "CD".repeat(20) },
    null,
  ]) {
    const e = linked(account);
    assert.equal(e.address, null);
    assert.ok(!JSON.stringify(e).includes("example.com"));
  }
});

test("sign-ins, transactions and unknown or malformed events are not kept", () => {
  for (const p of [
    { type: "user.authenticated", user: { id: "did:privy:abc123" } },
    { type: "user.created", user: { id: "did:privy:abc123" } },
    { type: "transaction.confirmed" },
    { type: "toString" },
    { type: 1 },
    {},
    null,
    [],
    "x",
  ]) assert.equal(toSecurityEvent(p), null, JSON.stringify(p));
});

test("a malformed user id is dropped", () => {
  for (const user_id of ["did:privy:../x", "abc", 5, { a: 1 }]) {
    assert.equal(toSecurityEvent({ type: "mfa.disabled", user_id }).privyId, null);
  }
});
