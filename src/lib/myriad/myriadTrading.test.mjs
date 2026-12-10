// Run with: npm test
// Myriad trading (2026-12-08): per-user sign-in for order-book orders (SIWE session JWT instead of the deprecated bare
// API key), cancel of open orders, claims routed by trading model, fee-aware buy sizes, no approval on AMM sells.
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  myriadOrderHash,
  normalizeMyriadOrderStruct,
  myriadObTokenId,
  myriadBuyShareAmountWeiFromUsd,
  myriadLimitPriceWeiFromCents,
} = await import("./orderBookEip712.ts");
const { myriadTakerFeeBps, myriadBuyAmountWeiForBudget, myriadBuyCostWei, myriadClampSellAmountWei, myriadMaxSellInput } =
  await import("./orderMath.ts");
const { myriadHmacSignature, myriadSignedKeyHeaders } = await import("./hmac.ts");
const { checkMyriadSiweMessage, jwtExpiryMs, sessionFromAuthResponse, isMyriadAccessFresh, isMyriadSignInRequired, isWalletRejection } =
  await import("./auth.ts");
const { createMyriadSessionStore, MyriadSignInError } = await import("./session.ts");
const { planMyriadClaim, isAllowedMyriadClaimTarget } = await import("./claimPlan.ts");
const { parseMyriadOrdersListPayload, parseMyriadUserMarketsPayload, isMyriadOrderOpen } = await import("./parseMyriadModalApi.ts");
const serverFetch = await import("./serverFetch.ts");

/* ---------------- order signing / hashing ---------------- */

// A live open order from GET https://api-v2.myriadprotocol.com/orders (public, 2026-12-08). marketId comes back as a number.
const LIVE_ROW = {
  orderHash: "0x439f5483b4120dac8049fba694f84dbc7acbe6af2d3b414f2171d9b86e35d88c",
  order: {
    trader: "0x45ED65b3a3dEebA28d439D5Ce5dA9b99F781D89a",
    marketId: 2255,
    outcomeId: 1,
    side: 0,
    amount: "61443932411674340",
    price: "930000000000000000",
    minFillAmount: "0",
    nonce: "1796754393585000",
    expiration: "0",
  },
  status: "open",
  filledAmount: "0",
  createdAt: "2026-12-08T18:26:33.873Z",
};

test("EIP-712: our domain + Order type give Myriad's own order hash (what DELETE /orders/:hash checks)", () => {
  const order = normalizeMyriadOrderStruct(LIVE_ROW.order);
  assert.ok(order);
  assert.equal(order.marketId, "2255", "uints as decimal strings, as POST/DELETE take them");
  assert.equal(myriadOrderHash(order), LIVE_ROW.orderHash);
  // any field changed → another hash (Myriad answers 400 "hash mismatch")
  assert.notEqual(myriadOrderHash({ ...order, nonce: "1796754393585001" }), LIVE_ROW.orderHash);
});

test("normalizeMyriadOrderStruct rejects incomplete or odd rows", () => {
  assert.equal(normalizeMyriadOrderStruct(null), null);
  assert.equal(normalizeMyriadOrderStruct({ ...LIVE_ROW.order, trader: "0x123" }), null);
  assert.equal(normalizeMyriadOrderStruct({ ...LIVE_ROW.order, outcomeId: 2 }), null);
  assert.equal(normalizeMyriadOrderStruct({ ...LIVE_ROW.order, nonce: undefined }), null);
  assert.equal(normalizeMyriadOrderStruct({ ...LIVE_ROW.order, amount: "1.5" }), null);
});

test("order-book share token id = (marketId << 1) | outcome (matches the API's outcomes[].tokenId)", () => {
  // GET /markets/will-microstrategy-hold-over-1m-btc-before-2027: id 1237, outcomes tokenId "2474" / "2475"
  assert.equal(myriadObTokenId(1237, 0), BigInt(2474));
  assert.equal(myriadObTokenId("1237", 1), BigInt(2475));
});

test("GET /orders rows keep the signed struct; open = still cancellable", () => {
  const rows = parseMyriadOrdersListPayload({ data: [LIVE_ROW, { ...LIVE_ROW, orderHash: "0x" + "1".repeat(64), status: "filled" }] });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].order?.nonce, "1796754393585000");
  assert.equal(isMyriadOrderOpen(rows[0]), true);
  assert.equal(isMyriadOrderOpen(rows[1]), false);
});

/* ---------------- amounts and fees ---------------- */

// fees.taker_fee_bps_array of live order-book markets (GET /markets?trading_model=ob, 2026-12-08)
const LIVE_TAKER_FEES = [3,7,10,14,18,21,25,28,32,36,39,43,46,50,54,57,61,64,68,72,75,79,82,86,90,93,97,100,104,108,111,115,118,122,126,129,133,136,140,144,147,151,154,158,162,165,169,172,176,180,176,172,169,165,162,158,154,151,147,144,140,136,133,129,126,122,118,115,111,108,104,100,97,93,90,86,82,79,75,72,68,64,61,57,54,50,46,43,39,36,32,28,25,21,18,14,10,7,3,1];

test("taker fee per cent of price: the market's table, else the documented peak formula", () => {
  assert.equal(myriadTakerFeeBps(50, LIVE_TAKER_FEES), 180);
  assert.equal(myriadTakerFeeBps(1, LIVE_TAKER_FEES), 3);
  assert.equal(myriadTakerFeeBps(99, LIVE_TAKER_FEES), 3, "symmetric: fee(99¢) = fee(1¢)");
  // no table: peak × min(c, 100 − c) / 50 (docs: 150 bps peak → 0.45 = 135 bps)
  assert.equal(myriadTakerFeeBps(45, undefined, 150), 135);
  assert.equal(myriadTakerFeeBps(50), 200, "default peak is above the live 180 bps");
  assert.equal(myriadTakerFeeBps(0, LIVE_TAKER_FEES), 0);
});

test("a buy of $X never needs more than $X (notional + taker fee), so Max buys aren't refused", () => {
  for (const [usd, cents] of [[1, 34], [10, 50], [123.45, 99], [0.5, 1], [7, 57]]) {
    const priceWei = myriadLimitPriceWeiFromCents(cents);
    const fee = myriadTakerFeeBps(cents, LIVE_TAKER_FEES);
    const amount = myriadBuyAmountWeiForBudget(priceWei, usd, fee);
    const cost = myriadBuyCostWei(amount, priceWei, fee);
    const budget = BigInt(Math.round(usd * 1e6)) * BigInt(1e12);
    assert.ok(cost <= budget, `$${usd} at ${cents}¢: cost ${cost} > ${budget}`);
    // and close to it: within 0.01% of the budget
    assert.ok(budget - cost <= budget / BigInt(10_000) + BigInt(1e6), `$${usd} at ${cents}¢ leaves too much unused`);
  }
  // with no fee it is the old notional-only size
  const p = myriadLimitPriceWeiFromCents(34);
  assert.equal(myriadBuyAmountWeiForBudget(p, 20, 0), myriadBuyShareAmountWeiFromUsd(p, 20));
  assert.equal(myriadBuyAmountWeiForBudget(p, 0, 50), "0");
  assert.equal(myriadBuyAmountWeiForBudget("0", 5, 50), "0");
});

test("sells: capped at the on-chain balance; Max rounds down", () => {
  assert.equal(myriadClampSellAmountWei("900", BigInt(833)), "833");
  assert.equal(myriadClampSellAmountWei("500", BigInt(833)), "500");
  assert.equal(myriadClampSellAmountWei("500", BigInt(0)), "0");
  assert.equal(myriadMaxSellInput(0.835), "0.83", "rounding up (0.84) would ask for more than is held");
  assert.equal(myriadMaxSellInput(12), "12");
  assert.equal(myriadMaxSellInput(0.29), "0.29");
  assert.equal(myriadMaxSellInput(0.004), "");
});

/* ---------------- HMAC (API key + secret) ---------------- */

async function webCryptoHmacHex(secret, message) {
  const key = await globalThis.crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

test("HMAC = hex HMAC-SHA256(secret, '<ts>.<METHOD>.<path+query>.<rawBody>') (docs example)", async () => {
  const body = JSON.stringify({ order: { marketId: "42" }, network_id: 56 });
  assert.equal(myriadHmacSignature("s3cr3t", "1796750000", "post", "/orders", body), await webCryptoHmacHex("s3cr3t", `1796750000.POST./orders.${body}`));
  assert.equal(myriadHmacSignature("s3cr3t", 1796750000, "GET", "/markets?limit=1"), await webCryptoHmacHex("s3cr3t", "1796750000.GET./markets?limit=1."));
  const h = myriadSignedKeyHeaders("key1", "s3cr3t", "GET", "https://api-v2.myriadprotocol.com/markets?limit=1&state=open", "", 1796750000123);
  assert.equal(h["x-api-key"], "key1");
  assert.equal(h["x-api-timestamp"], "1796750000", "unix seconds");
  assert.equal(h["x-api-signature"], await webCryptoHmacHex("s3cr3t", "1796750000.GET./markets?limit=1&state=open."));
});

/* ---------------- sign-in (SIWE session) ---------------- */

const ADDR = "0x45ED65b3a3dEebA28d439D5Ce5dA9b99F781D89a";
// shape of GET https://api-v2.myriadprotocol.com/auth/nonce?address=… (2026-12-08)
const siwe = (addr, nonce = "fcdb4bd79d53d6c0f976f8287346bfdd") =>
  `myriad.markets wants you to sign in with your Ethereum account:\n${addr}\n\nSign in to Myriad.\n\nURI: https://myriad.markets\nVersion: 1\nChain ID: 56\nNonce: ${nonce}\nIssued At: 2026-12-08T18:03:03.246Z`;

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (expSec, sub = "u1") => `${b64url({ alg: "HS256" })}.${b64url({ sub, exp: expSec })}.sig`;

test("the wallet only signs Myriad's sign-in text for this wallet", () => {
  assert.equal(checkMyriadSiweMessage(siwe(ADDR), ADDR), null);
  assert.equal(checkMyriadSiweMessage(siwe(ADDR.toLowerCase()), ADDR), null, "address case doesn't matter");
  assert.match(checkMyriadSiweMessage(siwe("0x0000000000000000000000000000000000000001"), ADDR), /another wallet/);
  assert.match(checkMyriadSiweMessage(siwe(ADDR).replace("myriad.markets wants", "evil.example wants"), ADDR), /invalid/);
  assert.match(checkMyriadSiweMessage(siwe(ADDR).replace(/Nonce: .*/, ""), ADDR), /invalid/);
  assert.match(checkMyriadSiweMessage(undefined, ADDR), /invalid/);
});

test("session from /auth/login: access expiry from the JWT, else 15 min", () => {
  const now = 1_796_750_000_000;
  const s = sessionFromAuthResponse({ accessToken: jwt(1_796_750_900), refreshToken: "r1", user: { id: "x" } }, ADDR, now);
  assert.equal(s.address, ADDR.toLowerCase());
  assert.equal(s.accessExpiresAt, 1_796_750_900_000);
  assert.equal(jwtExpiryMs(s.accessToken), 1_796_750_900_000);
  assert.equal(isMyriadAccessFresh(s, now), true);
  assert.equal(isMyriadAccessFresh(s, 1_796_750_850_000), false, "within the last minute: renew first");
  const opaque = sessionFromAuthResponse({ accessToken: "opaque-token-123" }, ADDR, now);
  assert.equal(opaque.accessExpiresAt, now + 15 * 60_000);
  assert.equal(opaque.refreshToken, null);
  assert.equal(sessionFromAuthResponse({ error: "x" }, ADDR, now), null);
});

test("which refusals mean 'sign in again'", () => {
  assert.equal(isMyriadSignInRequired(401), true);
  assert.equal(isMyriadSignInRequired(409, "NO_WALLET_CONNECTED"), true);
  assert.equal(isMyriadSignInRequired(403, "WALLET_MISMATCH"), true);
  assert.equal(isMyriadSignInRequired(400, null), false);
  assert.equal(isMyriadSignInRequired(409, null), false, "409 duplicate order is not a sign-in problem");
  assert.equal(isWalletRejection({ code: 4001, message: "x" }), true);
  assert.equal(isWalletRejection(new Error("User rejected the request.")), true);
  assert.equal(isWalletRejection(new Error("network down")), false);
});

/** Our /api/myriad/* routes, faked: counts calls, issues JWTs. */
function fakeMyriad({ now }) {
  const calls = [];
  let n = 0;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const state = { revoked: new Set(), loginFails: false };
  const fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    calls.push({ url, method, auth: headers.get("authorization") });
    if (url.startsWith("/api/myriad/auth/nonce")) {
      const addr = decodeURIComponent(url.split("address=")[1]);
      return json(200, { nonce: "abcdef0123456789", message: siwe(addr, "abcdef0123456789") });
    }
    if (url === "/api/myriad/auth/login") {
      if (state.loginFails) return json(502, { error: "Myriad sign-in unavailable" });
      const { message, signature } = JSON.parse(init.body);
      assert.match(message, /wants you to sign in/);
      assert.match(signature, /^0x[0-9a-f]{130}$/);
      n += 1;
      return json(200, { accessToken: jwt(Math.floor(now() / 1000) + 900, `a${n}`), refreshToken: `r${n}` });
    }
    if (url === "/api/myriad/auth/refresh") {
      const { refreshToken } = JSON.parse(init.body);
      if (state.revoked.has(refreshToken)) return json(401, { error: "invalid refresh token" });
      state.revoked.add(refreshToken); // rotated on use
      n += 1;
      return json(200, { accessToken: jwt(Math.floor(now() / 1000) + 900, `a${n}`), refreshToken: `r${n}` });
    }
    if (url.startsWith("/api/myriad/orders")) {
      const token = headers.get("authorization")?.slice(7);
      if (!token || state.revoked.has(token)) return json(401, { error: "Myriad orders 401: unauthorized" });
      return json(200, { orderHash: "0xabc", status: "open" });
    }
    return json(404, {});
  };
  return { fetch, calls, state };
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}

test("first order click: one sign-in signature, then the order goes with the session token", async () => {
  let t = 1_796_750_000_000;
  const api = fakeMyriad({ now: () => t });
  const storage = memoryStorage();
  const store = createMyriadSessionStore({ fetch: api.fetch, storage, now: () => t });
  let signed = 0;
  const sign = async (msg) => {
    signed += 1;
    assert.equal(checkMyriadSiweMessage(msg, ADDR), null);
    return "0x" + "ab".repeat(65);
  };
  const res = await store.authedFetch(ADDR, "/api/myriad/orders", { method: "POST", body: "{}" }, { sign });
  assert.equal(res.status, 200);
  assert.equal(signed, 1);
  assert.match(api.calls.at(-1).auth, /^Bearer /);
  // kept for the next clicks (and the next page load)
  assert.ok(storage.getItem(`rx-myriad-session:${ADDR.toLowerCase()}`));
  await store.authedFetch(ADDR, "/api/myriad/orders", { method: "POST", body: "{}" }, { sign });
  assert.equal(signed, 1, "no second signature while the session is fresh");

  // 20 min later the access token expired: renewed with the refresh token, no wallet window
  t += 20 * 60_000;
  const before = signed;
  const r2 = await store.authedFetch(ADDR, "/api/myriad/orders", { method: "POST", body: "{}" }, { sign });
  assert.equal(r2.status, 200);
  assert.equal(signed, before);
  assert.ok(api.calls.some((c) => c.url === "/api/myriad/auth/refresh"));
});

test("a poll and a click renewing at the same moment share one refresh (rotating tokens), no wallet window", async () => {
  let t = 1_796_750_000_000;
  const api = fakeMyriad({ now: () => t });
  const store = createMyriadSessionStore({ fetch: api.fetch, storage: memoryStorage(), now: () => t });
  let signed = 0;
  const sign = async () => {
    signed += 1;
    return "0x" + "ab".repeat(65);
  };
  await store.get(ADDR, { sign });
  t += 20 * 60_000;
  const [a, b] = await Promise.all([store.get(ADDR), store.get(ADDR, { sign })]);
  assert.equal(a.accessToken, b.accessToken);
  assert.equal(api.calls.filter((c) => c.url === "/api/myriad/auth/refresh").length, 1);
  assert.equal(signed, 1);
  assert.ok(store.peek(ADDR), "the renewed session is kept");
});

test("a session Myriad refuses is renewed once and the request retried", async () => {
  const t = 1_796_750_000_000;
  const api = fakeMyriad({ now: () => t });
  const store = createMyriadSessionStore({ fetch: api.fetch, storage: memoryStorage(), now: () => t });
  const sign = async () => "0x" + "cd".repeat(65);
  await store.get(ADDR, { sign });
  api.state.revoked.add(store.peek(ADDR).accessToken); // revoked server-side
  const res = await store.authedFetch(ADDR, "/api/myriad/orders", { method: "DELETE", body: "{}" }, { sign });
  assert.equal(res.status, 200);
  const orderCalls = api.calls.filter((c) => c.url.startsWith("/api/myriad/orders"));
  assert.equal(orderCalls.length, 2);
  assert.notEqual(orderCalls[0].auth, orderCalls[1].auth);
});

test("reads never open the wallet: no session → the legacy request, no sign-in", async () => {
  const t = 1_796_750_000_000;
  const api = fakeMyriad({ now: () => t });
  const store = createMyriadSessionStore({ fetch: api.fetch, storage: memoryStorage(), now: () => t });
  const res = await store.authedFetch(ADDR, "/api/myriad/orders?trader=x", { cache: "no-store" });
  assert.equal(res.status, 401, "the fake wants a token; the real legacy read still answers 200");
  assert.equal(api.calls.filter((c) => c.url.includes("/auth/")).length, 0);
  assert.equal(api.calls[0].auth, null);
});

test("closing the sign-in window stops the action with a clear message; a broken sign-in service doesn't", async () => {
  const t = 1_796_750_000_000;
  const api = fakeMyriad({ now: () => t });
  const store = createMyriadSessionStore({ fetch: api.fetch, storage: null, now: () => t });
  await assert.rejects(
    store.get(ADDR, { sign: async () => { throw Object.assign(new Error("User rejected the request."), { code: 4001 }); } }),
    (e) => e instanceof MyriadSignInError && e.userRejected && /Press the button again/.test(e.message),
  );
  api.state.loginFails = true;
  await assert.rejects(
    store.get(ADDR, { sign: async () => "0x" + "ef".repeat(65) }),
    (e) => e instanceof MyriadSignInError && !e.userRejected,
  );
});

/* ---------------- claims ---------------- */

test("claims: AMM via /markets/claim (voided: one per outcome held), order book via /positions/redeem(-voided)", () => {
  const base = { marketId: 68540, networkId: 56, voided: false, outcomeIdsHeld: [0] };
  assert.deepEqual(planMyriadClaim({ ...base, tradingModel: "amm" }), [
    { kind: "amm-claim", route: "/api/myriad/markets/claim", body: { market_id: 68540, network_id: 56 } },
  ]);
  assert.deepEqual(
    planMyriadClaim({ ...base, tradingModel: "amm", voided: true, outcomeIdsHeld: [1, 0, 1] }).map((s) => s.body.outcome_id),
    [0, 1],
  );
  assert.deepEqual(planMyriadClaim({ ...base, marketId: 1237, tradingModel: "ob" }), [
    { kind: "ob-redeem", route: "/api/myriad/positions/redeem", body: { market_id: 1237, network_id: 56, voided: false } },
  ]);
  assert.equal(planMyriadClaim({ ...base, marketId: 1237, tradingModel: "ob", voided: true })[0].body.voided, true);
  assert.deepEqual(planMyriadClaim({ ...base, marketId: 0, tradingModel: "amm" }), []);
  const allowed = ["0x39E66eE6b2ddaf4DEfDEd3038E0162180dbeF340", "0x6413734f92248D4B29ae35883290BD93212654Dc"];
  assert.equal(isAllowedMyriadClaimTarget("0x6413734f92248d4b29ae35883290bd93212654dc", allowed), true);
  assert.equal(isAllowedMyriadClaimTarget("0x000000000000000000000000000000000000dEaD", allowed), false);
});

test("positions keep the trading model; an AMM and an order-book market with the same number stay apart", () => {
  // GET /users/:address/markets item shape (2026-12-08)
  const item = (id, tradingModel, executionMode, pos, extra = {}) => ({
    market: { id, slug: `m-${tradingModel}-${id}`, title: `M ${id}`, state: extra.state ?? "open", voided: extra.voided ?? false, tradingModel, executionMode, networkId: 56 },
    portfolio: { positions: pos.map((p) => ({ marketId: id, networkId: 56, executionMode, winningsToClaim: false, voidedWinningsToClaim: false, ...p })) },
  });
  const rows = parseMyriadUserMarketsPayload({
    data: [
      item(1237, "ob", 1, [{ outcomeId: 1, shares: 0.83 }]),
      item(1237, "amm", 0, [{ outcomeId: 0, shares: 5, winningsToClaim: true }], { state: "resolved" }),
      item(900, "amm", 0, [{ outcomeId: 0, shares: 2, voidedWinningsToClaim: true }, { outcomeId: 1, shares: 3, voidedWinningsToClaim: true }], { state: "resolved", voided: true }),
      item(901, "ob", 1, [{ outcomeId: 0, shares: 4 }], { state: "closed" }),
      // live API after a claim: winningsToClaim stays true next to claimed / winningsClaimed
      item(4116, "ob", 1, [{ outcomeId: 1, shares: 1.5, status: "claimed", claimed: true, winningsToClaim: true, winningsClaimed: true }], { state: "resolved" }),
    ],
  });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(byKey).sort(), ["amm:1237", "amm:900", "ob:1237", "ob:4116", "ob:901"]);
  assert.equal(byKey["ob:4116"].redeemEligible, false, "already claimed");
  assert.equal(byKey["ob:1237"].tradingModel, "ob");
  assert.equal(byKey["ob:1237"].noShares, 0.83);
  assert.equal(byKey["ob:1237"].redeemEligible, false);
  assert.equal(byKey["amm:1237"].redeemEligible, true);
  assert.equal(byKey["amm:900"].voided, true);
  assert.deepEqual(byKey["amm:900"].outcomeIdsHeld, [0, 1]);
  assert.equal(byKey["ob:901"].redeemEligible, false, "closed (not resolved) and no winnings flag: nothing to claim yet");
});

test("flat GET /users/:address/portfolio rows (the fallback) parse too", () => {
  const rows = parseMyriadUserMarketsPayload({
    data: [
      { marketId: 827, marketSlug: "will-hype-flip-sol-in-2026", marketTitle: "HYPE", outcomeId: 1, networkId: 56, shares: 0.73, executionMode: 1, winningsToClaim: false, voidedWinningsToClaim: false },
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, "ob:827");
  assert.equal(rows[0].noShares, 0.73);
});

/* ---------------- server side ---------------- */

test("server: user requests carry only the user's token; public reads sign the app key and survive a refused key", async () => {
  const realFetch = globalThis.fetch;
  const env = { ...process.env };
  const seen = [];
  try {
    process.env.MYRIAD_API_BASE_URL = "https://api.example.test";
    process.env.MYRIAD_API_KEY = "app-key";
    process.env.MYRIAD_API_SECRET = "app-secret";
    let refuseKey = false;
    globalThis.fetch = async (url, init) => {
      const h = new Headers(init.headers);
      seen.push({ url, method: init.method, key: h.get("x-api-key"), sig: h.get("x-api-signature"), ts: h.get("x-api-timestamp"), auth: h.get("authorization") });
      if (refuseKey && h.get("x-api-key")) return new Response('{"code":"SIGNATURE_REQUIRED"}', { status: 401 });
      return new Response("{}", { status: 200 });
    };

    await serverFetch.myriadUserFetch("POST", "/orders", { bearer: "jwt.token.value", body: { a: 1 } });
    assert.equal(seen[0].auth, "Bearer jwt.token.value");
    assert.equal(seen[0].key, null, "no app key next to the user's token (a key trades as its own wallet)");

    await serverFetch.myriadUserFetch("GET", "/orders", { bearer: null, search: new URLSearchParams({ trader: ADDR }) });
    assert.equal(seen[1].key, "app-key", "legacy path: bare key");
    assert.equal(seen[1].sig, null, "never signed: a signed key would be refused for other traders");

    await serverFetch.myriadFetchText("/markets", new URLSearchParams({ limit: "1" }));
    assert.equal(seen[2].key, "app-key");
    assert.equal(seen[2].sig, myriadHmacSignature("app-secret", seen[2].ts, "GET", "/markets?limit=1", ""));

    refuseKey = true;
    const res = await serverFetch.myriadFetchText("/markets", new URLSearchParams({ limit: "1" }));
    assert.equal(res.status, 200, "retried without the key");
    assert.equal(seen.at(-1).key, null);
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
  }
});

test("server: Bearer header parsing and upstream error codes", () => {
  const req = (h) => new Request("https://x.test/api", { headers: h });
  assert.equal(serverFetch.bearerFromRequest(req({ Authorization: "Bearer abc.def.ghi" })), "abc.def.ghi");
  assert.equal(serverFetch.bearerFromRequest(req({ Authorization: "Basic abc" })), null);
  assert.equal(serverFetch.bearerFromRequest(req({})), null);
  assert.deepEqual(
    serverFetch.myriadUpstreamError('{"error":"No wallet connected to this account.","code":"NO_WALLET_CONNECTED"}', "Myriad orders", 409),
    { error: "Myriad orders 409: No wallet connected to this account.", code: "NO_WALLET_CONNECTED" },
  );
  assert.deepEqual(serverFetch.myriadUpstreamError("oops", "Myriad orders", 500), { error: "Myriad orders 500: oops" });
});
