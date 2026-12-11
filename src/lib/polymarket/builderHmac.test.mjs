// Run with: npm test
// Our server-side builder HMAC must equal Polymarket's own (WebCrypto) implementation, copied from
// @polymarket/client src/hmac.ts, for GETs (no body) and POSTs.
import { test } from "node:test";
import assert from "node:assert/strict";

const { buildPolymarketBuilderHmac } = await import("./builderHmac.ts");

async function sdkBuildHmacSignature(secret, timestamp, method, requestPath, body) {
  let message = `${timestamp}${method}${requestPath}`;
  if (body !== undefined) message += body;
  const sanitized = secret.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/=]/g, "");
  const raw = Uint8Array.from(atob(sanitized), (c) => c.charCodeAt(0));
  const key = await globalThis.crypto.subtle.importKey("raw", raw.buffer, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  let bin = "";
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_");
}

const SECRETS = ["c2VjcmV0LWtleS0xMjM0NTY3ODkwYWJjZGVm", "Zm9vYmFyLWJhei1xdXV4LTQyLS0tXy0tLS0_", "AAECAwQFBgcICQoLDA0ODw=="];
test("builder HMAC matches the SDK for GET (no body) and POST", async () => {
  for (const secret of SECRETS) {
    for (const [method, path, body] of [["GET", "/deployed?address=0xabc", undefined], ["POST", "/submit", '{"type":"WALLET","from":"0x1"}'], ["GET", "/nonce?address=0x2&type=WALLET", undefined]]) {
      const ts = 1764950400;
      assert.equal(buildPolymarketBuilderHmac(secret, ts, method, path, body), await sdkBuildHmacSignature(secret, ts, method, path, body), `${method} ${path}`);
    }
  }
});

test("builder HMAC matches the installed @polymarket/client buildHmacSignature", async () => {
  const { buildHmacSignature } = await import("@polymarket/client");
  for (const secret of SECRETS) {
    for (const [method, path, body] of [["GET", "/deployed?address=0xabc", undefined], ["POST", "/submit", '{"type":"WALLET","from":"0x1"}']]) {
      const ts = 1764950400;
      assert.equal(buildPolymarketBuilderHmac(secret, ts, method, path, body), await buildHmacSignature(secret, ts, method, path, body), `${method} ${path}`);
    }
  }
});
