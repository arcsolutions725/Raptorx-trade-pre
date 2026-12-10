// Run with: npm test
// Limitless partner trading (2026-12-08): HMAC request signing, order amounts and price math, the EIP-712 order,
// the server's check of a signed order, approvals from the venue, and the public portfolio rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  concat,
  encodeAbiParameters,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  stringToHex,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const { limitlessCanonicalMessage, limitlessHmacHeaders, limitlessHmacSignature } = await import("./hmac.ts");
const {
  buildLimitlessOrder,
  buyCashNeededRaw,
  isNewVenue,
  limitlessOrderTypedData,
  maxBuySpend,
  orderAmounts,
  parseLimitlessOrderRequest,
  partnerOrderBody,
  requiredApprovals,
  signedFeeRateBps,
  LIMITLESS_CTF_ADDRESS,
  LIMITLESS_USDC_ADDRESS,
} = await import("./order.ts");
const { flattenLimitlessPositions, limitlessLiveOrders, sharesInMarket } = await import("./positions.ts");
const { tradingModeFromMaintenance, executionTotals } = await import("./contract.ts");
const { parseLimitlessError } = await import("./errors.ts");

/* --------------------------------------------------------------------- HMAC */

// base64("raptorx-limitless-test-secret-01"). Expected signatures computed independently with Python's hmac
// module following the docs' Python example (developers/authentication).
const SECRET = "cmFwdG9yeC1saW1pdGxlc3MtdGVzdC1zZWNyZXQtMDE=";
const TS = "2026-12-08T12:00:00.000Z";
const VECTORS = [
  [
    "POST",
    "/orders",
    '{"order":{"salt":"1"},"ownerId":42,"orderType":"GTC","marketSlug":"btc-100k","onBehalfOf":42}',
    "/7sXJPk2Dbaf3SdCltAH2uWizCg+IX2QFK+EcO1n588=",
  ],
  ["GET", "/profiles/partner-accounts?account=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "", "+54Q4IUkaON5gzuO7yrwLR1iKbh5Q3uyvlIaEW8wPfU="],
  [
    "POST",
    "/orders/cancel-batch?onBehalfOf=42",
    '{"orderIds":["6f52b6d2-6c9e-4a5c-8a4f-28ab4b7ff203"]}',
    "eO9ufARmbk8gEPzFwY6lTAdV3+Q3veG8JtuW3C611bo=",
  ],
];

test("HMAC: canonical message is ts \\n METHOD \\n path?query \\n body", () => {
  assert.equal(limitlessCanonicalMessage(TS, "get", "/a?b=1"), `${TS}\nGET\n/a?b=1\n`);
  assert.equal(limitlessCanonicalMessage(TS, "POST", "/orders", "{}"), `${TS}\nPOST\n/orders\n{}`);
});

test("HMAC: matches the fixed vectors (documented algorithm)", () => {
  for (const [method, path, body, expected] of VECTORS) {
    assert.equal(limitlessHmacSignature(SECRET, limitlessCanonicalMessage(TS, method, path, body)), expected, `${method} ${path}`);
    const h = limitlessHmacHeaders({ tokenId: "tok_1", secret: SECRET, method, path, body, timestamp: TS });
    assert.deepEqual(h, { "lmts-api-key": "tok_1", "lmts-timestamp": TS, "lmts-signature": expected });
  }
});

test("HMAC: same result as a WebCrypto implementation of the docs' TypeScript example", async () => {
  for (const [method, path, body] of VECTORS) {
    const raw = Uint8Array.from(atob(SECRET), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${TS}\n${method}\n${path}\n${body}`)));
    const b64 = btoa(String.fromCharCode(...sig));
    assert.equal(limitlessHmacSignature(SECRET, limitlessCanonicalMessage(TS, method, path, body)), b64);
  }
});

test("HMAC: a fresh timestamp is ISO-8601 (within Limitless's 30 s window)", () => {
  const h = limitlessHmacHeaders({ tokenId: "t", secret: SECRET, method: "GET", path: "/x" });
  assert.match(h["lmts-timestamp"], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(Math.abs(Date.parse(h["lmts-timestamp"]) - Date.now()) < 5_000);
});

/* ------------------------------------------------------------------ amounts */

test("amounts: limit BUY spends at most the amount, price x contracts exact, contracts in 0.001 steps", () => {
  const r = orderAmounts({ side: "BUY", orderType: "GTC", usd: 10, price: 0.65 });
  assert.ok(r.ok);
  assert.deepEqual(r.amounts, { makerAmount: 9_999_600, takerAmount: 15_384_000, price: 0.65 });
  assert.equal(r.amounts.makerAmount * 1000, 650 * r.amounts.takerAmount);
  for (const [usd, price] of [[3, 0.01], [7.77, 0.333], [123.45, 0.999], [5, 0.5], [4.35, 0.29]]) {
    const x = orderAmounts({ side: "BUY", orderType: "GTC", usd, price });
    assert.ok(x.ok, `${usd}@${price}`);
    const milli = Math.round(price * 1000);
    assert.equal(BigInt(x.amounts.makerAmount) * 1000n, BigInt(milli) * BigInt(x.amounts.takerAmount), `exact ${usd}@${price}`);
    assert.ok(x.amounts.makerAmount <= Math.round(usd * 1e6), `budget ${usd}@${price}`);
    assert.equal(x.amounts.takerAmount % 1000, 0);
  }
});

test("amounts: limit SELL never sells more than held", () => {
  const r = orderAmounts({ side: "SELL", orderType: "GTC", shares: 9.8585, sharesBalance: 9.858, price: 0.29 });
  assert.ok(r.ok);
  assert.deepEqual(r.amounts, { makerAmount: 9_858_000, takerAmount: 2_858_820, price: 0.29 });
  const capped = orderAmounts({ side: "SELL", orderType: "GTC", shares: 50, sharesBalance: 30.769, price: 0.8 });
  assert.ok(capped.ok && capped.amounts.makerAmount === 30_769_000);
});

test("amounts: market (FOK) BUY = USDC to spend, SELL = shares, takerAmount 1, no price", () => {
  assert.deepEqual(orderAmounts({ side: "BUY", orderType: "FOK", usd: 5 }), { ok: true, amounts: { makerAmount: 5_000_000, takerAmount: 1 } });
  assert.deepEqual(orderAmounts({ side: "SELL", orderType: "FOK", shares: 9.858, sharesBalance: 9.858 }), {
    ok: true,
    amounts: { makerAmount: 9_858_000, takerAmount: 1 },
  });
  // floating point: 0.1 + 0.2 shares held, sell "Max"
  const r = orderAmounts({ side: "SELL", orderType: "FOK", shares: 0.1 + 0.2, sharesBalance: 0.3 });
  assert.ok(r.ok && r.amounts.makerAmount === 300_000);
});

test("amounts: errors", () => {
  assert.equal(orderAmounts({ side: "BUY", orderType: "FOK", usd: 0.00001 }).ok, false);
  assert.equal(orderAmounts({ side: "BUY", orderType: "GTC", usd: 5, price: 1 }).ok, false);
  assert.equal(orderAmounts({ side: "BUY", orderType: "GTC", usd: 5, price: 0 }).ok, false);
  assert.equal(orderAmounts({ side: "SELL", orderType: "FOK", shares: 1, sharesBalance: 0 }).ok, false);
  assert.equal(orderAmounts({ side: "SELL", orderType: "GTC", shares: 0.0004, price: 0.5 }).ok, false);
});

/* ---------------------------------------------------------- venue and fees */

const NEW_SIMPLE = {
  exchange: "0x05c748E2f4DcDe0ec9Fa8DDc40DE6b867f923fa5",
  adapter: null,
  feeModule: "0x7B6ffe5bA8B5ec7afB0AaBaE629D12dA5bC62565",
  feeModuleType: "COLLATERAL",
};
const LEGACY_NEGRISK = {
  exchange: "0xe3E00BA3a9888d1DE4834269f62ac008b4BB5C47",
  adapter: "0x6151EF8368b6316c1aa3C68453EF083ad31E712D",
};
const NEW_NEGRISK = { ...LEGACY_NEGRISK, feeModule: "0x01b7dF643247B377D5c39FcC40b9c28B4A827524", feeModuleType: "COLLATERAL" };

test("fees: 0 on new venues, the owner's rate on legacy fee markets, 0 on legacy fee-free markets", () => {
  assert.equal(isNewVenue(NEW_SIMPLE), true);
  assert.equal(isNewVenue(LEGACY_NEGRISK), false);
  assert.equal(signedFeeRateBps({ venue: NEW_SIMPLE, feeEnabled: true, profileFeeRateBps: 150 }), 0);
  assert.equal(signedFeeRateBps({ venue: LEGACY_NEGRISK, feeEnabled: true, profileFeeRateBps: 150 }), 150);
  assert.equal(signedFeeRateBps({ venue: LEGACY_NEGRISK, feeEnabled: true, profileFeeRateBps: null }), 0);
  assert.equal(signedFeeRateBps({ venue: LEGACY_NEGRISK, feeEnabled: false, profileFeeRateBps: 150 }), 0);
});

test("fees: new fee venues reserve 5% of a buy", () => {
  assert.equal(buyCashNeededRaw(10_000_000, NEW_SIMPLE, true), 10_500_000n);
  assert.equal(buyCashNeededRaw(1_000_001, NEW_SIMPLE, true), 1_050_002n); // rounds the reserve up
  assert.equal(buyCashNeededRaw(10_000_000, LEGACY_NEGRISK, true), 10_000_000n);
  assert.equal(buyCashNeededRaw(10_000_000, NEW_SIMPLE, false), 10_000_000n);
  assert.equal(maxBuySpend(105, NEW_SIMPLE, true), 100);
  assert.equal(maxBuySpend(105, LEGACY_NEGRISK, true), 105);
});

test("approvals come from the market's venue", () => {
  const usdc = LIMITLESS_USDC_ADDRESS;
  assert.deepEqual(
    requiredApprovals({ side: "BUY", venue: NEW_SIMPLE }).map((a) => [a.kind, a.token, a.spender]),
    [
      ["erc20", usdc, NEW_SIMPLE.exchange],
      ["erc20", usdc, NEW_SIMPLE.feeModule],
    ],
  );
  assert.deepEqual(
    requiredApprovals({ side: "BUY", venue: NEW_SIMPLE, postOnly: true }).map((a) => a.spender),
    [NEW_SIMPLE.exchange],
  );
  assert.deepEqual(
    requiredApprovals({ side: "SELL", venue: LEGACY_NEGRISK }).map((a) => [a.kind, a.token, a.spender]),
    [
      ["erc1155", LIMITLESS_CTF_ADDRESS, LEGACY_NEGRISK.exchange],
      ["erc1155", LIMITLESS_CTF_ADDRESS, LEGACY_NEGRISK.adapter],
    ],
  );
  assert.deepEqual(
    requiredApprovals({ side: "SELL", venue: NEW_NEGRISK }).map((a) => [a.kind, a.spender]),
    [
      ["erc1155", NEW_NEGRISK.exchange],
      ["erc1155", NEW_NEGRISK.adapter],
      ["erc20", NEW_NEGRISK.feeModule],
    ],
  );
});

/* -------------------------------------------------------------- the order */

const account = privateKeyToAccount(keccak256(stringToHex("raptorx limitless unit test key")));
const TOKEN = "21663261930182749594516319256699838954096048392475476656340473299749526033558";

function sampleOrder(over = {}) {
  const r = orderAmounts({ side: "BUY", orderType: "GTC", usd: 10, price: 0.65 });
  return buildLimitlessOrder({
    maker: account.address.toLowerCase(),
    tokenId: TOKEN,
    side: "BUY",
    amounts: r.amounts,
    feeRateBps: 0,
    salt: "1796752800000123",
    ...over,
  });
}

test("order: documented struct (checksummed maker = signer, zero taker, expiration 0, nonce 0, EOA)", () => {
  const o = sampleOrder();
  assert.deepEqual(o, {
    salt: "1796752800000123",
    maker: account.address,
    signer: account.address,
    taker: "0x0000000000000000000000000000000000000000",
    tokenId: TOKEN,
    makerAmount: 9_999_600,
    takerAmount: 15_384_000,
    expiration: "0",
    nonce: 0,
    feeRateBps: 0,
    side: 0,
    signatureType: 0,
    price: 0.65,
  });
});

test("order: EIP-712 digest equals a hand-built one (EIP-712 spec), and the signature recovers to the maker", async () => {
  const o = sampleOrder();
  const typed = limitlessOrderTypedData(o, NEW_SIMPLE.exchange.toLowerCase());
  const k = (s) => keccak256(toBytes(s));
  const domainSep = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [
        k("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
        k("Limitless CTF Exchange"),
        k("1"),
        8453n,
        NEW_SIMPLE.exchange,
      ],
    ),
  );
  const typeHash = k(
    "Order(uint256 salt,address maker,address signer,address taker,uint256 tokenId,uint256 makerAmount,uint256 takerAmount,uint256 expiration,uint256 nonce,uint256 feeRateBps,uint8 side,uint8 signatureType)",
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "address" },
        { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" },
        { type: "uint256" }, { type: "uint8" }, { type: "uint8" },
      ],
      [typeHash, 1796752800000123n, account.address, account.address, "0x0000000000000000000000000000000000000000",
        BigInt(TOKEN), 9_999_600n, 15_384_000n, 0n, 0n, 0n, 0, 0],
    ),
  );
  const digest = keccak256(concat(["0x1901", domainSep, structHash]));
  assert.equal(hashTypedData(typed), digest);

  const signature = await account.signTypedData(typed);
  assert.equal(await recoverTypedDataAddress({ ...typed, signature }), account.address);
});

test("server check: a valid signed order passes and comes out normalized", async () => {
  const o = sampleOrder();
  const signature = await account.signTypedData(limitlessOrderTypedData(o, NEW_SIMPLE.exchange));
  const r = parseLimitlessOrderRequest({
    order: { ...o, maker: o.maker.toLowerCase(), signer: o.signer.toLowerCase(), expiration: 0, signature },
    orderType: "GTC",
    marketSlug: "btc-up-or-down-15-min-1796752800",
  });
  assert.ok(r.ok, r.error);
  assert.equal(r.value.order.maker, account.address);
  assert.equal(r.value.order.expiration, "0");
  assert.equal(r.value.order.price, 0.65);

  const body = partnerOrderBody(r.value, 789);
  assert.deepEqual(Object.keys(body).sort(), ["marketSlug", "onBehalfOf", "order", "orderType", "ownerId"]);
  assert.equal(body.ownerId, 789);
  assert.equal(body.onBehalfOf, 789);
  assert.deepEqual(
    Object.keys(body.order).sort(),
    ["expiration", "feeRateBps", "maker", "makerAmount", "nonce", "price", "salt", "side", "signature", "signatureType", "signer", "taker", "takerAmount", "tokenId"],
  );
  assert.equal(partnerOrderBody({ ...r.value, postOnly: true }, 789).postOnly, true);
});

test("server check: market orders (FOK) carry no price and takerAmount 1", async () => {
  const amounts = orderAmounts({ side: "BUY", orderType: "FOK", usd: 5 }).amounts;
  const o = buildLimitlessOrder({ maker: account.address, tokenId: TOKEN, side: "BUY", amounts, feeRateBps: 0, salt: "5" });
  const signature = await account.signTypedData(limitlessOrderTypedData(o, NEW_SIMPLE.exchange));
  const ok = parseLimitlessOrderRequest({ order: { ...o, signature }, orderType: "FOK", marketSlug: "m-1" });
  assert.ok(ok.ok);
  assert.equal("price" in ok.value.order, false);
  assert.equal(parseLimitlessOrderRequest({ order: { ...o, signature, price: 0.5 }, orderType: "FOK", marketSlug: "m-1" }).ok, false);
  assert.equal(parseLimitlessOrderRequest({ order: { ...o, signature, takerAmount: 2 }, orderType: "FOK", marketSlug: "m-1" }).ok, false);
});

test("server check: rejects what Limitless or our rules don't allow", async () => {
  const o = sampleOrder();
  const signature = await account.signTypedData(limitlessOrderTypedData(o, NEW_SIMPLE.exchange));
  const base = { order: { ...o, signature }, orderType: "GTC", marketSlug: "m-1" };
  const bad = (patch, top = {}) => parseLimitlessOrderRequest({ ...base, ...top, order: { ...base.order, ...patch } });
  assert.equal(bad({ signer: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }).ok, false, "signer != maker");
  assert.equal(bad({ nonce: 1 }).ok, false, "nonce");
  assert.equal(bad({ expiration: "1700000000" }).ok, false, "expiration");
  assert.equal(bad({ signatureType: 2 }).ok, false, "smart-wallet signature type");
  assert.equal(bad({ takerAmount: 15_384_001 }).ok, false, "price x contracts not exact");
  assert.equal(bad({ price: 0.6505 }).ok, false, "4-decimal price");
  assert.equal(bad({ makerAmount: 99 }).ok, false, "below 100 raw");
  assert.equal(bad({ taker: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }).ok, false, "private taker");
  assert.equal(bad({ extra: 1 }).ok, false, "unknown order field");
  assert.equal(bad({}, { ownerId: 1 }).ok, false, "client may not pick the owner");
  assert.equal(bad({}, { onBehalfOf: 1 }).ok, false, "client may not pick onBehalfOf");
  assert.equal(bad({}, { marketSlug: "../orders" }).ok, false, "slug");
  assert.equal(bad({}, { postOnly: true, orderType: "FAK" }).ok, false, "postOnly only on GTC");
  assert.equal(bad({ signature: "0x1234" }).ok, false, "signature length");
});

/* ---------------------------------------------------------------- portfolio */

// Shape of GET /portfolio/{account}/positions, from the live API (2026-12-08), trimmed.
const PORTFOLIO = {
  clob: [
    {
      market: {
        slug: "manchester-city-1796115638908",
        title: "Manchester City",
        status: "FUNDED",
        closed: false,
        conditionId: "0x72a7",
        negRiskRequestId: "0x7296",
        yesPositionId: "111",
        noPositionId: "222",
        deadline: "2026-12-10T20:00:00.000Z",
        winningOutcomeIndex: null,
      },
      orders: {
        liveOrders: [
          { id: "5412cadd-883f-4a32-b3c8-0520798bd6fa", ownerId: 1440375, token: "222", type: "GTC", status: "LIVE", side: "BUY", price: "0.97", originalSize: "100000000", remainingSize: "40000000", createdAt: "2026-12-08T17:41:07.273Z" },
        ],
      },
      positions: {
        yes: { cost: "2858820", marketValue: "2730666", realisedPnl: "0", unrealizedPnl: "-128154" },
        no: { cost: "0", marketValue: "0" },
      },
      tokensBalance: { yes: "9858000", no: "0" },
    },
    {
      market: { slug: "dollar4b-1791384146605", title: "$4B", closed: false, yesPositionId: "333", noPositionId: "444" },
      orders: { liveOrders: [{ id: "35506709-f282-449c-b15e-6bfeb113bbb5", ownerId: 1440375, token: "333", status: "LIVE", side: "SELL", price: "0.01", originalSize: "100000000", remainingSize: "100000000", createdAt: "2026-12-08T18:00:00.000Z" }] },
      positions: { yes: { cost: "0" }, no: { cost: "0" } },
      tokensBalance: { yes: "0", no: "0" },
    },
  ],
};

test("positions: shares from tokensBalance (not the USDC cost), one row per outcome held", () => {
  const rows = flattenLimitlessPositions(PORTFOLIO);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].outcome, "Yes");
  assert.equal(rows[0].shares, 9.858);
  assert.equal(rows[0].size, 9.858);
  assert.equal(rows[0].costUsd, 2.85882);
  assert.equal(rows[0].negRisk, true);
  assert.deepEqual(sharesInMarket(rows, "manchester-city-1796115638908"), { yes: 9.858, no: 0 });
  assert.deepEqual(flattenLimitlessPositions({ clob: [], amm: [], group: [] }), []);
});

test("open orders: every market's live orders, newest first, with outcome and sizes in shares", () => {
  const orders = limitlessLiveOrders(PORTFOLIO);
  assert.deepEqual(
    orders.map((o) => [o.id.slice(0, 8), o.marketSlug, o.outcome, o.side, o.price, o.originalSize, o.remainingSize]),
    [
      ["35506709", "dollar4b-1791384146605", "Yes", "SELL", 0.01, 100, 100],
      ["5412cadd", "manchester-city-1796115638908", "No", "BUY", 0.97, 100, 40],
    ],
  );
});

/* ------------------------------------------------------ status and errors */

test("maintenance: the strongest active trading effect", () => {
  assert.equal(tradingModeFromMaintenance({ active: [], scheduled: [] }), "normal");
  assert.equal(
    tradingModeFromMaintenance({
      active: [{ startsAt: "x", effects: [{ target: "trading", mode: "post_only" }] }, { startsAt: "y", effects: [{ target: "trading", mode: "cancel_only" }] }],
      scheduled: [{ startsAt: "z", effects: [{ target: "trading", mode: "disabled" }] }],
    }),
    "cancel_only",
  );
  assert.equal(tradingModeFromMaintenance(null), "normal");
});

test("execution totals in shares / USDC", () => {
  assert.deepEqual(executionTotals({ totalsRaw: { contractsGross: "15384000", usdGross: "9999600" } }), { filledShares: 15.384, filledUsd: 9.9996 });
  assert.deepEqual(executionTotals({ totalsRaw: { contractsGross: "0", usdGross: "0" } }), { filledShares: null, filledUsd: null });
});

test("errors: fee mismatch keeps the rate, maintenance and validation messages are readable", () => {
  assert.deepEqual(parseLimitlessError(400, { code: "FEE_RATE_MISMATCH", expectedFeeRateBps: 150 }), {
    code: "FEE_RATE_MISMATCH",
    message: "The fee rate changed. Sign again to place the order.",
    expectedFeeRateBps: 150,
  });
  assert.equal(parseLimitlessError(425, { code: "cancel_only" }).code, "TRADING_PAUSED");
  assert.equal(parseLimitlessError(425, { message: "too old" }).code, null);
  assert.match(parseLimitlessError(400, { message: "Insufficient collateral allowance for the order fee." }).message, /trading fee/);
  assert.match(parseLimitlessError(400, { message: "Insufficient collateral balance" }).message, /Not enough USDC/);
  assert.match(parseLimitlessError(400, { message: [{ field: "price", message: "price must not be greater than 0.999" }] }).message, /^Limitless: price must/);
  assert.match(parseLimitlessError(400, "Market has already been resolved").message, /closed/);
  assert.match(parseLimitlessError(502, "").message, /isn't responding/);
});
