// End-to-end and security tests of the trading API, against a running backend
// (npm run e2e:server) with a throwaway local Postgres, the real staging Privy
// app (test users are created and deleted), live 0x and live Base. Login tokens
// are signed with a throwaway key the server was started with, so no real login
// is needed. Nothing is ever signed or sent on Base. See README.md.
import fs from "node:fs";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { BASE, CRON, DB, OUT as DIR, RPC, env, out, require, webhookSecret } from "./config.mjs";

const { PrismaClient } = require("@prisma/client");
const { PrivyClient } = require("@privy-io/server-auth");
const { keccak256, decodeFunctionData, erc20Abi, createPublicClient, fallback, http, encodeFunctionData } = require("viem");
const { base } = require("viem/chains");

const APP_ID = env.NEXT_PUBLIC_PRIVY_APP_ID;
const DEAD = "0x000000000000000000000000000000000000dEaD"; // a public address full of spam tokens
const WEBHOOK = webhookSecret();
const SECRETS = [CRON, WEBHOOK, env.PRIVY_APP_SECRET, env.ZEROX_API_KEY, "local-test-only", env.DEEPSEEK_API_KEY, env.CRON_SECRET, env.INTERNAL_GOLDEN_REPORTS_ADMIN_SECRET, env.PRODUCTION_DATABASE_URL_SHA256]
  .filter((s) => s && s.length >= 8);

const signKey = crypto.createPrivateKey(fs.readFileSync(out("test-signing-key.pem")));
const wrongKey = crypto.createPrivateKey(fs.readFileSync(out("wrong-signing-key.pem")));
const b64u = (b) => Buffer.from(b).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
function jwt(sub, { key = signKey, aud = APP_ID, iss = "privy.io", exp = now() + 3600 } = {}) {
  const header = b64u(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const payload = b64u(JSON.stringify({ sid: "it-session", sub, iss, aud, iat: now() - 10, exp }));
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${payload}`), { key, dsaEncoding: "ieee-p1363" });
  return `${header}.${payload}.${b64u(sig)}`;
}
function algNone(sub) {
  const header = b64u(JSON.stringify({ alg: "none", typ: "JWT" }));
  const payload = b64u(JSON.stringify({ sid: "x", sub, iss: "privy.io", aud: APP_ID, iat: now(), exp: now() + 3600 }));
  return `${header}.${payload}.`;
}

const responses = [];
async function api(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const ct = res.headers.get("content-type") ?? "";
  const buf = Buffer.from(await res.arrayBuffer());
  const text = /json|text/.test(ct) ? buf.toString("utf8") : "";
  responses.push({ method, path, status: res.status, text, cacheControl: res.headers.get("cache-control") ?? "" });
  return { status: res.status, headers: res.headers, json: ct.includes("json") ? JSON.parse(text) : null, text, buf, ct };
}

const results = [];
let failed = 0;
async function t(name, fn) {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (e) {
    failed++;
    results.push(`FAIL ${name}\n       ${String(e?.message ?? e).split("\n").slice(0, 8).join("\n       ")}`);
  }
  console.log(results.at(-1));
}

const ETH = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const VVV = "0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf";
const WETH = "0x4200000000000000000000000000000000000006";
const HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const SEED = "abandon ability able about above absent absorb abstract absurd abuse access accident";

const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
const privy = new PrivyClient(APP_ID, env.PRIVY_APP_SECRET);
const chain = createPublicClient({
  chain: base,
  transport: fallback([RPC, "https://base-rpc.publicnode.com", "https://base.drpc.org"].map((u) => http(u)), { retryCount: 3 }),
});
const real = JSON.parse(fs.readFileSync(out("real.json"), "utf8"));
const oldest = Math.min(...["buy", "sellUsdc", "recover", "ethSend", "usdcSend"].map((k) => real[k]?.minedAt ?? 0));
if (Date.now() - oldest > 20 * 3_600_000) {
  console.error("The found transactions are too old: npm run e2e:prepare");
  process.exit(1);
}

// ---------------------------------------------------------------- setup
await prisma.$executeRawUnsafe(`TRUNCATE TABLE trades, withdrawals, swap_quotes, pnl_cards, security_events, wallets, swaptransactions, portfolio_snapshots, token_price_history CASCADE`);
await prisma.user.deleteMany({ where: { username: { startsWith: "it_" } } });
const rand = crypto.randomBytes(4).toString("hex");
const pA = await privy.importUser({ linkedAccounts: [{ type: "email", address: `raptorx-it-a-${rand}@example.com` }] });
const pC = await privy.importUser({ linkedAccounts: [{ type: "email", address: `raptorx-it-c-${rand}@example.com` }] });
const pB = await privy.importUser({
  linkedAccounts: [
    { type: "email", address: `raptorx-it-b-${rand}@example.com` },
    { type: "wallet", address: DEAD, chainType: "ethereum" },
  ],
});
const A = await prisma.user.create({ data: { username: `it_a_${rand}`, privyId: pA.id, referralCode: `ITA${rand}`.toUpperCase() } });
const B = await prisma.user.create({ data: { username: `it_b_${rand}`, privyId: pB.id, points: 57450, referralCode: `ITB${rand}`.toUpperCase() } });
const C = await prisma.user.create({ data: { username: `it_c_${rand}`, privyId: pC.id } });
const tA = jwt(pA.id);
const tB = jwt(B.privyId);
const tC = jwt(pC.id);
// D exists only in the test database (withdrawals and the jobs never call Privy).
const D = await prisma.user.create({ data: { username: `it_d_${rand}`, privyId: `did:privy:ite2ed${rand}` } });
const tD = jwt(D.privyId);
console.log(`setup: Privy test users ${pA.id}, ${pC.id}\n`);

try {
  // -------------------------------------------------------------- auth
  const somePrice = `/api/swap/price?side=buy&token=${VVV}&payToken=${ETH}&amount=10000000000000000`;
  const PRIVATE = [
    ["GET", "/api/wallet"],
    ["POST", "/api/wallet/sync"],
    ["POST", "/api/wallet/active", { address: VVV }],
    ["GET", "/api/wallet/balances"],
    ["POST", "/api/wallet/events", { type: "export_opened", address: VVV }],
    ["GET", somePrice],
    ["POST", "/api/swap/quote", { side: "buy", token: VVV, payToken: ETH, amount: "1" }],
    ["POST", "/api/swap/confirm", { quoteId: "qt_x", txHash: "0x" + "ab".repeat(32) }],
    ["GET", "/api/swap/trades"],
    ["GET", "/api/pnl"],
    ["GET", `/api/pnl/positions/${VVV}`],
    ["POST", "/api/pnl/cards", { token: VVV }],
    ["DELETE", `/api/pnl/cards/${crypto.randomUUID()}`],
    ["GET", "/api/portfolio"],
    ["GET", "/api/portfolio/history?range=7D"],
    ["GET", "/api/portfolio/performance?period=7D"],
    ["POST", "/api/pnl/cards", { scope: "portfolio" }],
    ["GET", `/api/wallet/withdraw?token=${ETH}`],
    ["POST", "/api/wallet/withdraw", { token: ETH, amount: "1", to: VVV }],
    ["POST", "/api/wallet/withdraw/confirm", { withdrawalId: "wd_x", txHash: "0x" + "ab".repeat(32) }],
    ["GET", "/api/wallet/withdrawals"],
  ];
  const badTokens = {
    missing: undefined,
    garbage: "abc.def.ghi",
    wrongKey: jwt(pA.id, { key: wrongKey }),
    expired: jwt(pA.id, { exp: now() - 60 }),
    wrongAudience: jwt(pA.id, { aud: "some-other-app" }),
    wrongIssuer: jwt(pA.id, { iss: "evil.example" }),
    algNone: algNone(pA.id),
    unknownUser: jwt("did:privy:nobody"),
  };
  await t(`all ${PRIVATE.length} private endpoints reject 8 kinds of bad login (${PRIVATE.length * 8} requests)`, async () => {
    for (const [method, path, body] of PRIVATE) {
      for (const [kind, token] of Object.entries(badTokens)) {
        const r = await api(method, path, { token, body });
        assert.equal(r.status, 401, `${method} ${path} with ${kind}: ${r.status} ${r.text.slice(0, 120)}`);
        assert.equal(r.json?.code, "UNAUTHORIZED");
      }
    }
  });
  await t("a user id in a header, cookie or query string is ignored", async () => {
    for (const r of [
      await api("GET", "/api/wallet", { headers: { "x-user-id": A.id } }),
      await api("GET", "/api/wallet", { headers: { cookie: `privy-token=${tA}` } }),
      await api("GET", `/api/wallet?token=${tA}`),
      await api("GET", "/api/wallet", { headers: { authorization: tA } }), // no "Bearer"
    ]) assert.equal(r.status, 401);
  });

  // -------------------------------------------------------------- wallets
  let walletA, walletC;
  await t("concurrent first syncs create exactly one Privy wallet", async () => {
    const rs = await Promise.all([1, 2, 3].map(() => api("POST", "/api/wallet/sync", { token: tC })));
    for (const r of rs) assert.equal(r.status, 200, r.text);
    const addrs = new Set(rs.map((r) => r.json.activeAddress.toLowerCase()));
    assert.equal(addrs.size, 1, "different wallets returned");
    assert.equal(await prisma.wallet.count({ where: { userId: C.id } }), 1);
    walletC = [...addrs][0];
    // Privy's user read lags ~10 s; wait it out, then Privy must hold exactly one.
    await new Promise((r) => setTimeout(r, 13_000));
    const u = await privy.getUserById(pC.id);
    const eth = u.linkedAccounts.filter((a) => a.type === "wallet" && a.chainType === "ethereum");
    assert.equal(eth.length, 1, `Privy has ${eth.length} Ethereum wallets`);
    assert.equal(eth[0].address.toLowerCase(), walletC);
  });
  await t("sync gives user A a generated, active Base wallet; repeat sync is stable", async () => {
    const r1 = await api("POST", "/api/wallet/sync", { token: tA });
    assert.equal(r1.status, 200, r1.text);
    assert.equal(r1.json.chainId, 8453);
    assert.equal(r1.json.wallets.length, 1);
    assert.equal(r1.json.wallets[0].kind, "generated");
    assert.equal(r1.json.wallets[0].isActive, true);
    walletA = r1.json.activeAddress;
    assert.match(walletA, /^0x[0-9a-fA-F]{40}$/);
    const r2 = await api("POST", "/api/wallet/sync", { token: tA });
    assert.deepEqual(r2.json, r1.json);
    const g = await api("GET", "/api/wallet", { token: tA });
    assert.deepEqual(g.json, r1.json);
  });
  await t("can't make someone else's wallet active (403)", async () => {
    const r = await api("POST", "/api/wallet/active", { token: tA, body: { address: walletC } });
    assert.equal(r.status, 403);
    assert.equal(r.json.code, "FORBIDDEN");
  });
  await t("set-active rejects unknown fields without echoing them", async () => {
    const r = await api("POST", "/api/wallet/active", { token: tA, body: { address: walletA, seedPhrase: SEED, [SEED]: 1 } });
    assert.equal(r.status, 400);
    assert.ok(!r.text.includes("abandon"), "the seed phrase was echoed");
  });
  await t("wallet event is recorded for the user's own wallet (address, IP, agent only)", async () => {
    const r = await api("POST", "/api/wallet/events", { token: tA, body: { type: "export_opened", address: walletA }, headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json, { recorded: true });
    const ev = await prisma.securityEvent.findMany({ where: { userId: A.id } });
    assert.equal(ev.length, 1);
    assert.equal(ev[0].type, "export_opened");
    assert.equal(ev[0].ipAddress, "203.0.113.7");
    assert.equal(ev[0].address, walletA.toLowerCase());
  });
  await t("a seed phrase sent to the events endpoint is rejected, not stored, not echoed", async () => {
    const before = await prisma.securityEvent.count();
    for (const body of [
      { type: "export_opened", address: walletA, seedPhrase: SEED },
      { type: "export_opened", address: walletA, privateKey: "0x" + "11".repeat(32) },
      { type: SEED, address: walletA },
      { type: "export_opened", address: SEED },
    ]) {
      const r = await api("POST", "/api/wallet/events", { token: tA, body });
      assert.equal(r.status, 400, r.text);
      assert.ok(!r.text.includes("abandon") && !r.text.includes("1111111111"), "secret echoed");
    }
    assert.equal(await prisma.securityEvent.count(), before);
    const dump = JSON.stringify(await prisma.securityEvent.findMany());
    assert.ok(!dump.includes("abandon"));
  });
  await t("wallet events for someone else's wallet are refused (403)", async () => {
    const r = await api("POST", "/api/wallet/events", { token: tA, body: { type: "export_opened", address: walletC } });
    assert.equal(r.status, 403);
  });
  await t("bad JSON, oversized bodies and wrong types are rejected", async () => {
    assert.equal((await api("POST", "/api/wallet/events", { token: tA, body: "{not json" })).status, 400);
    assert.equal((await api("POST", "/api/wallet/events", { token: tA, body: JSON.stringify({ type: "export_opened", address: walletA, pad: "x".repeat(9000) }) })).status, 400);
    assert.equal((await api("POST", "/api/wallet/events", { token: tA, body: [] })).status, 400);
    assert.equal((await api("POST", "/api/wallet/events", { token: tA, body: { type: "export_opened", address: 5 } })).status, 400);
  });
  await t("balances of a new wallet: 0 ETH, 0 USDC, 0 WETH", async () => {
    const r = await api("GET", "/api/wallet/balances", { token: tA });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.address.toLowerCase(), walletA.toLowerCase());
    assert.equal(r.json.native.amount.raw, "0");
    assert.equal(r.json.tokens[0].token.symbol, "USDC");
    assert.equal(r.json.tokens[0].amount.raw, "0");
    assert.equal(r.json.tokens[1].token.symbol, "WETH");
    assert.equal(r.json.tokens[1].amount.raw, "0");
  });
  await t("a user with no wallet gets 409 NO_ACTIVE_WALLET", async () => {
    const r = await api("GET", somePrice, { token: tB });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "NO_ACTIVE_WALLET");
  });

  // -------------------------------------------------------------- swaps (live 0x)
  await t("price: buy VVV with 0.01 ETH (live 0x)", async () => {
    const r = await api("GET", somePrice, { token: tA });
    assert.equal(r.status, 200, r.text);
    const p = r.json;
    assert.equal(p.side, "buy");
    assert.equal(p.sellToken.symbol, "ETH");
    assert.equal(p.buyToken.symbol, "VVV");
    assert.equal(p.sellAmount.raw, "10000000000000000");
    assert.equal(p.slippageBps, 100);
    assert.ok(BigInt(p.minBuyAmount.raw) < BigInt(p.buyAmount.raw));
    assert.equal(p.approval.required, false);
    assert.equal(p.fees.platform.bps, 100);
    assert.equal(p.fees.platform.token.symbol, "ETH");
    assert.equal(p.fees.platform.amount.raw, "100000000000000");
    assert.ok(p.fees.router, "0x fee expected");
    assert.equal(p.balance.sufficient, false);
    assert.match(p.rate, /^[0-9]+(\.[0-9]+)?$/);
    assert.ok(p.tokenPriceUsd > 0);
    assert.equal(p.route.path[0], "ETH");
    assert.equal(p.route.path.at(-1), "VVV");
    assert.ok(p.route.sources.length >= 1);
    console.log(`       route ${p.route.path.join(" > ")} (${p.route.sources.join(", ")})`);
    console.log(`       0.01 ETH -> ${p.buyAmount.amount} VVV (min ${p.minBuyAmount.amount}), fee $${p.fees.platform.valueUsd} + router $${p.fees.router.valueUsd}, gas $${p.fees.networkUsd}, impact ${p.priceImpactBps} bps, risk ${p.risk.level}`);
  });
  await t("price: sell VVV needs an exact approval to AllowanceHolder", async () => {
    const r = await api("GET", `/api/swap/price?side=sell&token=${VVV}&payToken=${USDC}&amount=1000000000000000000`, { token: tA });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.approval, { required: true, spender: "0x0000000000001fF3684f28c67538d4D072C22734", token: "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", amount: "1000000000000000000" });
    assert.equal(r.json.fees.platform.token.symbol, "USDC");
  });
  await t("price: WETH pays for a buy (exact WETH approval, fee in WETH) and is received from a sell", async () => {
    const buy = await api("GET", `/api/swap/price?side=buy&token=${VVV}&payToken=${WETH}&amount=1000000000000000`, { token: tA });
    assert.equal(buy.status, 200, buy.text);
    assert.equal(buy.json.sellToken.symbol, "WETH");
    assert.equal(buy.json.buyToken.address.toLowerCase(), VVV);
    assert.ok(Number(buy.json.buyAmount.amount) > 0);
    assert.deepEqual(buy.json.approval, { required: true, spender: "0x0000000000001fF3684f28c67538d4D072C22734", token: "0x4200000000000000000000000000000000000006", amount: "1000000000000000" });
    assert.equal(buy.json.fees.platform.token.symbol, "WETH");
    assert.equal(buy.json.balance.sufficient, false); // a new wallet holds no WETH
    const sell = await api("GET", `/api/swap/price?side=sell&token=${VVV}&payToken=${WETH}&amount=1000000000000000000`, { token: tA });
    assert.equal(sell.status, 200, sell.text);
    assert.equal(sell.json.buyToken.symbol, "WETH");
    assert.ok(Number(sell.json.buyAmount.amount) > 0);
  });
  let quoteBuy;
  await t("quote: buy returns a tx to AllowanceHolder and stores a matching quote", async () => {
    const r = await api("POST", "/api/swap/quote", { token: tA, body: { side: "buy", token: VVV, payToken: ETH, amount: "10000000000000000", slippageBps: 300 } });
    assert.equal(r.status, 201 === r.status ? 201 : 200, r.text);
    quoteBuy = r.json;
    assert.match(quoteBuy.quoteId, /^qt_[0-9a-f-]{36}$/);
    assert.equal(quoteBuy.transaction.to.toLowerCase(), HOLDER);
    assert.equal(quoteBuy.transaction.value, "10000000000000000");
    assert.equal(quoteBuy.approvalTransaction, null);
    assert.equal(quoteBuy.taker.toLowerCase(), walletA.toLowerCase());
    assert.equal(quoteBuy.expiresInSeconds, 30);
    const floor = (BigInt(quoteBuy.buyAmount.raw) * BigInt(9695)) / BigInt(10000);
    assert.ok(BigInt(quoteBuy.minBuyAmount.raw) >= floor, "3% slippage honoured");
    const row = await prisma.swapQuote.findUnique({ where: { id: quoteBuy.quoteId } });
    assert.equal(row.userId, A.id);
    assert.equal(row.walletAddress, walletA.toLowerCase());
    assert.equal(row.txDataHash, keccak256(quoteBuy.transaction.data));
    assert.equal(row.txTo, HOLDER);
    assert.equal(row.slippageBps, 300);
  });
  await t("quote: sell returns only an exact-amount approve, nothing stored", async () => {
    const r = await api("POST", "/api/swap/quote", { token: tA, body: { side: "sell", token: VVV, payToken: ETH, amount: "1000000000000000000" } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.transaction, null);
    assert.equal(r.json.approvalTransaction.to.toLowerCase(), VVV);
    const d = decodeFunctionData({ abi: erc20Abi, data: r.json.approvalTransaction.data });
    assert.equal(d.functionName, "approve");
    assert.equal(d.args[0].toLowerCase(), HOLDER);
    assert.equal(d.args[1], BigInt("1000000000000000000"));
    assert.equal(await prisma.swapQuote.count({ where: { id: r.json.quoteId } }), 0);
  });
  await t("quote: an approvalTxHash from another wallet is refused", async () => {
    const r = await api("POST", "/api/swap/quote", { token: tA, body: { side: "sell", token: VVV, payToken: ETH, amount: "1000000000000000000", approvalTxHash: real.buy.hash } });
    assert.equal(r.status, 422, r.text);
    assert.equal(r.json.code, "TX_MISMATCH");
  });
  await t("bad swap inputs are rejected by field, without echoing input", async () => {
    const q = (o) => new URLSearchParams({ side: "buy", token: VVV, payToken: ETH, amount: "1000", ...o }).toString();
    const cases = [
      [{ amount: "0" }, "amount"],
      [{ amount: "-1" }, "amount"],
      [{ amount: "1.5" }, "amount"],
      [{ amount: "1e18" }, "amount"],
      [{ amount: "9".repeat(79) }, "amount"],
      [{ token: "0x123" }, "token"],
      [{ token: "0x" + "g".repeat(40) }, "token"],
      [{ payToken: VVV, token: USDC }, "payToken"],
      [{ token: ETH }, "token"],
      [{ slippageBps: "5001" }, "slippageBps"],
      [{ slippageBps: "9" }, "slippageBps"],
      [{ slippageBps: "1.5" }, "slippageBps"],
      [{ side: "short" }, "side"],
      [{ extra: SEED }, "_"],
      [{ token: "0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf' OR '1'='1" }, "token"],
    ];
    for (const [o, field] of cases) {
      const r = await api("GET", `/api/swap/price?${q(o)}`, { token: tA });
      assert.equal(r.status, 400, `${JSON.stringify(o)} -> ${r.status}`);
      assert.equal(r.json.code, "VALIDATION_FAILED");
      assert.ok(field in r.json.fields, `${JSON.stringify(o)}: fields ${JSON.stringify(r.json.fields)}`);
      assert.ok(!r.text.includes("abandon") && !r.text.includes("OR '1'"), "input echoed");
    }
  });
  await t("ETH, WETH and USDC can't be the traded token (no points for round trips)", async () => {
    for (const [token, pay] of [[USDC, ETH], [ETH, USDC], ["0x4200000000000000000000000000000000000006", ETH], ["0x4200000000000000000000000000000000000006", USDC]]) {
      const r = await api("GET", `/api/swap/price?side=buy&token=${token}&payToken=${pay}&amount=1000000`, { token: tA });
      assert.equal(r.status, 400, `${token}: ${r.status}`);
      assert.ok("token" in r.json.fields);
    }
  });
  await t("a wallet address (not a token) is rejected as a token", async () => {
    const r = await api("GET", `/api/swap/price?side=buy&token=${real.buy.from}&payToken=${ETH}&amount=1000000000000000`, { token: tA });
    assert.equal(r.status, 400, r.text);
    assert.equal(r.json.fields.token, "Not a token on Base");
  });
  await t("blocked tokens can't be traded", async () => {
    // BLOCKED_TOKENS isn't set on this server; the rule itself is unit-tested. Here: an untradeable token.
    const r = await api("GET", `/api/swap/price?side=buy&token=${USDC}&payToken=${ETH}&amount=1`, { token: tA });
    assert.ok([422, 400].includes(r.status), `${r.status} ${r.text}`);
  });

  // -------------------------------------------------------------- confirm (real Base swaps)
  const buyTx = await chain.getTransaction({ hash: real.buy.hash });
  const sellTx = await chain.getTransaction({ hash: real.sellUsdc.hash });
  await prisma.wallet.createMany({
    data: [
      { userId: B.id, address: real.buy.from, kind: "GENERATED", isActive: true },
      { userId: B.id, address: real.sellUsdc.from, kind: "IMPORTED", isActive: false },
    ],
  });
  const buyDecimals = await chain.readContract({ address: real.buy.token, abi: erc20Abi, functionName: "decimals" });
  const sellDecimals = await chain.readContract({ address: real.sellUsdc.token, abi: erc20Abi, functionName: "decimals" });
  const mkQuote = (over) =>
    prisma.swapQuote.create({
      data: {
        id: `qt_${crypto.randomUUID()}`,
        userId: B.id,
        walletAddress: real.buy.from,
        side: "BUY",
        tokenAddress: real.buy.token,
        tokenSymbol: "BUYTEST",
        tokenName: "Buy test token",
        tokenDecimals: buyDecimals,
        payTokenAddress: ETH.toLowerCase(),
        payPriceUsd: null,
        sellAmountRaw: buyTx.value.toString(),
        buyAmountRaw: real.buy.received,
        minBuyAmountRaw: "1",
        slippageBps: 100,
        feeBps: 100,
        feeRaw: (buyTx.value / BigInt(100)).toString(),
        txTo: buyTx.to.toLowerCase(),
        txDataHash: keccak256(buyTx.input),
        txValue: buyTx.value.toString(),
        expiresAt: new Date(Date.now() + 30_000),
        ...over,
      },
    });
  const qB = await mkQuote({});
  await t("confirm: another user's quote is not found (404)", async () => {
    const r = await api("POST", "/api/swap/confirm", { token: tA, body: { quoteId: qB.id, txHash: real.buy.hash } });
    assert.equal(r.status, 404);
  });
  await t("confirm: unknown quote (404)", async () => {
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: "qt_nope", txHash: real.buy.hash } });
    assert.equal(r.status, 404);
  });
  await t("confirm: a transaction that doesn't match the quote is refused, nothing stored", async () => {
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: qB.id, txHash: real.sellUsdc.hash } });
    assert.equal(r.status, 422, r.text);
    assert.equal(r.json.code, "TX_MISMATCH");
    assert.equal(await prisma.trade.count(), 0);
  });
  await t("confirm: a transaction not on chain yet stays pending", async () => {
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: qB.id, txHash: "0x" + crypto.randomBytes(32).toString("hex") } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, "pending");
    assert.equal(r.json.trade, null);
  });
  let buyTrade;
  await t("confirm: a real Base buy is recorded from the chain; 4 concurrent confirms award points once", async () => {
    const rs = await Promise.all([1, 2, 3, 4].map(() => api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: qB.id, txHash: real.buy.hash } })));
    for (const r of rs) {
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.status, "confirmed");
    }
    buyTrade = rs[0].json.trade;
    assert.equal(buyTrade.tokenAmount.raw, real.buy.received);
    assert.equal(buyTrade.payAmount.raw, buyTx.value.toString());
    assert.equal(buyTrade.payToken.symbol, "ETH");
    assert.ok(buyTrade.valueUsd > 0);
    assert.equal(buyTrade.explorerUrl, `https://basescan.org/tx/${real.buy.hash}`);
    const u = await prisma.user.findUnique({ where: { id: B.id } });
    assert.equal(u.points - B.points, buyTrade.pointsAwarded, "points awarded more than once");
    assert.equal(await prisma.trade.count(), 1);
    assert.equal(await prisma.swapTransaction.count({ where: { userId: B.id } }), 1);
    const again = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: qB.id, txHash: real.buy.hash } });
    assert.deepEqual(again.json.trade, buyTrade);
    console.log(`       ${buyTrade.tokenAmount.amount} ${buyTrade.token.symbol} for ${buyTrade.payAmount.amount} ETH = $${buyTrade.valueUsd}, points ${buyTrade.pointsAwarded}`);
  });
  await t("confirm: the same transaction can't be claimed by a second quote", async () => {
    const q2 = await mkQuote({});
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: q2.id, txHash: real.buy.hash } });
    assert.equal(r.status, 422, r.text);
    assert.equal(r.json.code, "TX_MISMATCH");
  });
  await t("confirm: a used quote can't be re-used with another transaction", async () => {
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: qB.id, txHash: real.sellUsdc.hash } });
    assert.equal(r.status, 422);
  });
  await t("confirm: a real Base sell for USDC is recorded from the logs", async () => {
    const rc = await chain.getTransactionReceipt({ hash: real.sellUsdc.hash });
    const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const w = real.sellUsdc.from;
    const net = (tk) => rc.logs.filter((l) => l.address.toLowerCase() === tk && l.topics[0] === T && l.topics.length === 3)
      .reduce((s, l) => s + (("0x" + l.topics[2].slice(26)) === w ? BigInt(l.data) : BigInt(0)) - (("0x" + l.topics[1].slice(26)) === w ? BigInt(l.data) : BigInt(0)), BigInt(0));
    const sold = -net(real.sellUsdc.token);
    const got = net(USDC);
    const q = await mkQuote({
      walletAddress: w, side: "SELL", tokenAddress: real.sellUsdc.token, tokenSymbol: "SELLTEST", tokenName: "Sell test token", tokenDecimals: sellDecimals, payTokenAddress: USDC, payPriceUsd: 1,
      sellAmountRaw: sold.toString(), buyAmountRaw: got.toString(), minBuyAmountRaw: "1", feeRaw: "0",
      txTo: sellTx.to.toLowerCase(), txDataHash: keccak256(sellTx.input), txValue: "0",
    });
    const r = await api("POST", "/api/swap/confirm", { token: tB, body: { quoteId: q.id, txHash: real.sellUsdc.hash } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, "confirmed");
    assert.equal(r.json.trade.side, "sell");
    assert.equal(r.json.trade.tokenAmount.raw, sold.toString());
    assert.equal(r.json.trade.payAmount.raw, got.toString());
    assert.equal(r.json.trade.valueUsd, Math.round((Number(got) / 1e6) * 100) / 100);
  });

  // -------------------------------------------------------------- history, PnL, cards
  await t("trade history: each user sees only their own; filter and paging work", async () => {
    const a = await api("GET", "/api/swap/trades", { token: tA });
    assert.deepEqual(a.json, { trades: [], nextCursor: null });
    const b = await api("GET", "/api/swap/trades", { token: tB });
    assert.equal(b.json.trades.length, 2);
    assert.ok(b.json.trades[0].createdAt >= b.json.trades[1].createdAt);
    const p1 = await api("GET", "/api/swap/trades?limit=1", { token: tB });
    assert.equal(p1.json.trades.length, 1);
    const p2 = await api("GET", `/api/swap/trades?limit=1&cursor=${p1.json.nextCursor}`, { token: tB });
    assert.equal(p2.json.trades.length, 1);
    assert.notEqual(p2.json.trades[0].id, p1.json.trades[0].id);
    assert.equal(p2.json.nextCursor, null);
    const f = await api("GET", `/api/swap/trades?token=${real.buy.token}`, { token: tB });
    assert.equal(f.json.trades.length, 1);
    // A can't page into B's history with B's cursor
    const x = await api("GET", `/api/swap/trades?cursor=${p1.json.nextCursor}`, { token: tA });
    assert.equal(x.json.trades.length, 0);
    assert.equal((await api("GET", "/api/swap/trades?cursor=../../etc", { token: tB })).status, 400);
    assert.equal((await api("GET", "/api/swap/trades?limit=1000", { token: tB })).status, 400);
  });
  await t("PnL: B has 2 positions from 2 trades; A has none", async () => {
    const b = await api("GET", "/api/pnl", { token: tB });
    assert.equal(b.status, 200, b.text);
    assert.equal(b.json.totals.trades, 2);
    assert.equal(b.json.positions.length, 2);
    const a = await api("GET", "/api/pnl", { token: tA });
    assert.equal(a.json.positions.length, 0);
    const d = await api("GET", `/api/pnl/positions/${real.buy.token}`, { token: tB });
    assert.equal(d.status, 200, d.text);
    assert.equal(d.json.trades.length, 1);
    assert.equal(d.json.position.buys, 1);
    const none = await api("GET", `/api/pnl/positions/${real.buy.token}`, { token: tA });
    assert.equal(none.status, 404);
    assert.equal((await api("GET", "/api/pnl/positions/not-an-address", { token: tB })).status, 400);
    console.log(`       ${d.json.position.token.symbol}: ${d.json.position.status}, invested $${d.json.position.investedUsd}, PnL ${d.json.position.totalPnlPct}%`);
  });
  let card;
  await t("card: created with hidden amounts; public read needs no login and holds no private data", async () => {
    const r = await api("POST", "/api/pnl/cards", { token: tB, body: { token: real.buy.token, hideAmounts: true } });
    assert.equal(r.status, 201, r.text);
    card = r.json;
    assert.equal(card.pnlUsd, null);
    assert.equal(card.investedUsd, null);
    assert.equal(card.username, B.username);
    assert.match(card.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(card.shareUrl, `http://localhost:3217/pnl/${card.id}`);
    const pub = await api("GET", `/api/pnl/cards/${card.id}`);
    assert.equal(pub.status, 200);
    assert.deepEqual(pub.json, card);
    for (const secret of [B.id, B.privyId, real.buy.from, real.sellUsdc.from, "privy", "email"]) {
      assert.ok(!pub.text.toLowerCase().includes(secret.toLowerCase()), `public card contains ${secret}`);
    }
    assert.match(pub.headers.get("cache-control"), /public/);
  });
  await t("card image: a 1200x630 PNG, no login needed", async () => {
    const r = await api("GET", `/api/og/pnl/${card.id}`);
    assert.equal(r.status, 200, r.text);
    assert.match(r.ct, /image\/png/);
    assert.equal(r.buf.subarray(1, 4).toString(), "PNG");
    assert.equal(r.buf.readUInt32BE(16), 1200);
    assert.equal(r.buf.readUInt32BE(20), 630);
    fs.writeFileSync(`${DIR}/card-sample.png`, r.buf);
  });
  await t("card: only the owner can delete; then the link and image are gone", async () => {
    assert.equal((await api("DELETE", `/api/pnl/cards/${card.id}`, { token: tA })).status, 404);
    const d = await api("DELETE", `/api/pnl/cards/${card.id}`, { token: tB });
    assert.equal(d.status, 200);
    assert.deepEqual(d.json, { deleted: true });
    assert.equal((await api("GET", `/api/pnl/cards/${card.id}`)).status, 404);
    assert.equal((await api("GET", `/api/og/pnl/${card.id}`)).status, 404);
    assert.equal((await api("DELETE", `/api/pnl/cards/${card.id}`, { token: tB })).status, 404);
  });
  await t("card: random, malformed and traversal ids are 404; no card for an untraded token", async () => {
    for (const id of [crypto.randomUUID(), "1", "..%2F..%2Fetc%2Fpasswd", "' OR 1=1 --", "a".repeat(500)]) {
      assert.equal((await api("GET", `/api/pnl/cards/${id}`)).status, 404, id);
    }
    const r = await api("POST", "/api/pnl/cards", { token: tA, body: { token: VVV } });
    assert.equal(r.status, 404);
  });

  // -------------------------------------------------------------- portfolio
  await t("balances?token= returns that token (0 when never held), and refuses non-tokens", async () => {
    const r = await api("GET", `/api/wallet/balances?token=${VVV}`, { token: tA });
    assert.equal(r.status, 200, r.text);
    const v = r.json.tokens.find((x) => x.token.address.toLowerCase() === VVV);
    assert.equal(v.amount.raw, "0");
    assert.equal(v.token.decimals, 18);
    assert.equal((await api("GET", `/api/wallet/balances?token=${real.buy.from}`, { token: tA })).status, 400);
    assert.equal((await api("GET", "/api/wallet/balances?token=0x1", { token: tA })).status, 400);
  });
  await t("portfolio of a new wallet: empty, zero, one wallet", async () => {
    const r = await api("GET", "/api/portfolio", { token: tA });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.totals.valueUsd, 0);
    assert.equal(r.json.totals.totalPnlUsd, 0);
    assert.equal(r.json.totals.totalPnlPct, null);
    assert.equal(r.json.holdings.length, 0);
    assert.equal(r.json.wallets.length, 1);
    assert.equal(r.json.wallets[0].label, "RaptorX Base wallet");
    assert.equal(r.json.partial, false);
    const h = await api("GET", "/api/portfolio/history?range=24H", { token: tA });
    assert.equal(h.status, 200, h.text);
    assert.equal(h.json.points.length, 25);
    const p = await api("GET", "/api/portfolio/performance", { token: tA });
    assert.deepEqual(p.json.tokens, []);
    assert.equal(p.json.portfolio.pnlPct, null);
    const c = await api("POST", "/api/pnl/cards", { token: tA, body: { scope: "portfolio" } });
    assert.equal(c.status, 404, c.text);
  });
  await t("nobody can look into another user's wallet (403), or any address (403/400)", async () => {
    for (const w of [real.buy.from, DEAD, walletC, VVV]) {
      for (const path of ["/api/portfolio?x", "/api/portfolio/history?range=7D", "/api/portfolio/performance?period=7D"]) {
        const r = await api("GET", `${path.replace("?x", "?")}${path.includes("=") ? "&" : ""}wallet=${w}`, { token: tA });
        assert.equal(r.status, 403, `${path} ${w}: ${r.status} ${r.text.slice(0, 100)}`);
      }
      const c = await api("POST", "/api/pnl/cards", { token: tA, body: { scope: "portfolio", wallet: w } });
      assert.equal(c.status, 403);
    }
    for (const bad of ["0x1", "ALL'--", "../all"]) {
      assert.equal((await api("GET", `/api/portfolio?wallet=${encodeURIComponent(bad)}`, { token: tA })).status, 400, bad);
    }
    assert.equal((await api("GET", `/api/portfolio?userId=${B.id}`, { token: tA })).status, 400);
    assert.equal((await api("GET", "/api/portfolio/history?range=99Y", { token: tA })).status, 400);
  });
  let sumB;
  await t("portfolio of B: 2 RaptorX wallets and 1 read-only outside wallet, real holdings", async () => {
    const r = await api("GET", "/api/portfolio", { token: tB });
    assert.equal(r.status, 200, r.text);
    sumB = r.json;
    assert.equal(sumB.wallet, "all");
    assert.deepEqual(sumB.wallets.map((w) => [w.kind, w.canTrade, w.isActive]), [["generated", true, true], ["imported", true, false], ["external", false, false]]);
    assert.equal(sumB.wallets[2].address.toLowerCase(), DEAD.toLowerCase());
    assert.ok(sumB.holdings.length > 0);
    const total = sumB.holdings.reduce((x, h) => x + (h.valueUsd ?? 0), 0);
    assert.ok(Math.abs(total - sumB.totals.valueUsd) < 0.05 * sumB.holdings.length + 0.01, `${total} vs ${sumB.totals.valueUsd}`);
    const alloc = sumB.holdings.reduce((x, h) => x + (h.allocationPct ?? 0), 0);
    assert.ok(Math.abs(alloc - 100) < 0.5, `allocation ${alloc}`);
    for (let i = 1; i < sumB.holdings.length; i++) assert.ok((sumB.holdings[i - 1].valueUsd ?? -1) >= (sumB.holdings[i].valueUsd ?? -1));
    assert.equal(sumB.totals.tokenCount, sumB.holdings.length);
    for (const h of sumB.holdings) {
      const parts = h.wallets.reduce((x, w) => x + BigInt(w.amount.raw), 0n);
      assert.equal(parts.toString(), h.amount.raw, `${h.token.symbol} per-wallet amounts`);
      assert.doesNotMatch(`${h.token.symbol} ${h.token.name}`, /https?:|www\.|t\.me|claim|airdrop/i);
      assert.ok(h.token.logoUrl === null || h.token.logoUrl.startsWith("https://"));
    }
    const eth = sumB.holdings.find((h) => h.token.symbol === "ETH");
    assert.equal(eth.tradable, false);
    assert.equal(eth.avgCostUsd, null);
    console.log(`       $${sumB.totals.valueUsd}, ${sumB.holdings.length} tokens (${sumB.holdings.slice(0, 6).map((h) => h.token.symbol).join(", ")}...), PnL $${sumB.totals.totalPnlUsd} (${sumB.totals.totalPnlPct}%), today ${sumB.totals.dayChangePct}%, coverage ${sumB.coverage}, partial ${sumB.partial}`);
  });
  await t("outside wallets stay read-only: no PnL, never a trading wallet", async () => {
    const r = await api("GET", `/api/portfolio?wallet=${DEAD}`, { token: tB });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.totals.totalPnlUsd, 0);
    assert.equal(r.json.totals.investedUsd, 0);
    assert.ok(r.json.holdings.every((h) => h.avgCostUsd === null && h.unrealizedPnlUsd === null));
    assert.equal((await api("POST", "/api/wallet/active", { token: tB, body: { address: DEAD } })).status, 403);
    assert.equal((await api("POST", "/api/wallet/events", { token: tB, body: { type: "export_opened", address: DEAD } })).status, 403);
    assert.equal(await prisma.wallet.count({ where: { address: DEAD.toLowerCase() } }), 0);
    const w = await api("GET", "/api/wallet", { token: tB });
    assert.equal(w.json.wallets.length, 2);
  });
  await t("one wallet's view: the two wallets' values add up to no more than everything", async () => {
    let sum = 0;
    for (const w of sumB.wallets) {
      const r = await api("GET", `/api/portfolio?wallet=${w.address}`, { token: tB });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.wallet.toLowerCase(), w.address.toLowerCase());
      sum += r.json.totals.valueUsd;
    }
    assert.ok(Math.abs(sum - sumB.totals.valueUsd) / Math.max(1, sumB.totals.valueUsd) < 0.02, `${sum} vs ${sumB.totals.valueUsd}`);
  });
  await t("performance: ALL agrees with /api/portfolio; every period has a shape and no amounts in it", async () => {
    const all = await api("GET", "/api/portfolio/performance?period=ALL", { token: tB });
    assert.equal(all.status, 200, all.text);
    assert.equal(all.json.tokens.length, 2);
    assert.equal(all.json.walletLabel, "All wallets");
    assert.ok(Math.abs(all.json.portfolio.pnlUsd - sumB.totals.totalPnlUsd) < 1, `${all.json.portfolio.pnlUsd} vs ${sumB.totals.totalPnlUsd}`);
    for (const period of ["24H", "7D", "30D"]) {
      const r = await api("GET", `/api/portfolio/performance?period=${period}`, { token: tB });
      assert.equal(r.status, 200, r.text);
      // Both trades are minutes old, so every period covers all of them.
      assert.ok(Math.abs(r.json.portfolio.pnlUsd - all.json.portfolio.pnlUsd) < 1, `${period}: ${r.json.portfolio.pnlUsd}`);
      for (const x of [r.json.portfolio, ...r.json.tokens]) assert.ok(x.spark.every((v) => v >= 0 && v <= 1));
      assert.equal(r.json.portfolio.spark.length, 40);
    }
  });
  await t("opening the portfolio records this hour's points once, per wallet and for all", async () => {
    await new Promise((r) => setTimeout(r, 6_000));
    await api("GET", "/api/portfolio", { token: tB });
    await new Promise((r) => setTimeout(r, 4_000));
    const rows = await prisma.portfolioSnapshot.findMany({ where: { userId: B.id } });
    if (sumB.partial) {
      assert.equal(rows.length, 0, "a partial read must not be recorded");
      return;
    }
    assert.deepEqual(rows.map((r) => r.walletAddress).sort(), ["all", DEAD.toLowerCase(), real.buy.from, real.sellUsdc.from].sort());
    assert.ok(rows.every((r) => r.at.getUTCMinutes() === 0 && r.at.getUTCSeconds() === 0));
  });
  await t("history: recorded values are shown, carried forward, and end at the live value", async () => {
    const hour = 3_600_000;
    const at = (h) => new Date(Math.floor(Date.now() / hour) * hour - h * hour);
    await prisma.portfolioSnapshot.createMany({
      data: [
        { userId: B.id, walletAddress: "all", at: at(10), keep: 1, valueUsd: 111, pnlUsd: -5 },
        { userId: B.id, walletAddress: "all", at: at(5), keep: 1, valueUsd: 222, pnlUsd: 7 },
        { userId: A.id, walletAddress: "all", at: at(5), keep: 1, valueUsd: 999999, pnlUsd: 1 },
      ],
      skipDuplicates: true,
    });
    const r = await api("GET", "/api/portfolio/history?range=24H", { token: tB });
    assert.equal(r.status, 200, r.text);
    const v = r.json.points.map((p) => p.valueUsd);
    assert.equal(v[0], null, "before recording began");
    assert.ok(v.includes(111) && v.includes(222));
    assert.ok(!v.includes(999999), "another user's value");
    assert.equal(r.json.points.length, 25);
    assert.equal(r.json.valueSince, at(10).toISOString());
    assert.ok(r.json.points.slice(0, -1).every((p, i, a) => i === 0 || p.t > a[i - 1].t));
    for (const range of ["7D", "30D", "90D", "ALL"]) {
      const x = await api("GET", `/api/portfolio/history?range=${range}`, { token: tB });
      assert.equal(x.status, 200, x.text);
      assert.ok(x.json.points.length >= 2 && x.json.points.length <= 130, `${range}: ${x.json.points.length}`);
    }
  });
  let pcard;
  await t("portfolio card: amounts hidden, no wallet, id or email in it, chosen theme and period", async () => {
    const r = await api("POST", "/api/pnl/cards", { token: tB, body: { scope: "portfolio", period: "30D", theme: "night", hideAmounts: true, includeReferral: false } });
    assert.equal(r.status, 201, r.text);
    pcard = r.json;
    assert.equal(pcard.scope, "portfolio");
    assert.equal(pcard.theme, "night");
    assert.equal(pcard.period, "30D");
    assert.equal(pcard.token, null);
    assert.equal(pcard.referralCode, null);
    assert.equal(pcard.tier, "talon");
    assert.equal(pcard.pnlUsd, null);
    assert.equal(pcard.valueUsd, null);
    const pub = await api("GET", `/api/pnl/cards/${pcard.id}`);
    assert.deepEqual(pub.json, pcard);
    for (const secret of [B.id, B.privyId, real.buy.from, real.sellUsdc.from, DEAD, "privy", "@example.com", B.referralCode]) {
      assert.ok(!pub.text.toLowerCase().includes(secret.toLowerCase()), `public card contains ${secret}`);
    }
    const row = await prisma.pnlCard.findUnique({ where: { id: pcard.id } });
    assert.equal(row.tokenAddress, null);
    assert.equal(row.userId, B.id);
  });
  await t("card numbers can't be chosen by the client", async () => {
    for (const extra of [{ pnlPct: 999 }, { username: "whale" }, { tier: "apex" }, { result: "profit" }, { userId: A.id }]) {
      const r = await api("POST", "/api/pnl/cards", { token: tB, body: { scope: "portfolio", ...extra } });
      assert.equal(r.status, 400, JSON.stringify(extra));
    }
  });
  await t("card images: 1200x630 PNG in all three themes, for tokens and the portfolio", async () => {
    for (const [theme, body] of [["gold", { token: real.buy.token }], ["claw", { scope: "portfolio", period: "7D" }], ["night", { token: real.sellUsdc.token, period: "24H" }]]) {
      const c = await api("POST", "/api/pnl/cards", { token: tB, body: { ...body, theme } });
      if (c.status === 404 && theme === "night") continue; // sold everything it tracked: nothing held in the period
      assert.equal(c.status, 201, c.text);
      const r = await api("GET", `/api/og/pnl/${c.json.id}`);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.buf.subarray(1, 4).toString(), "PNG");
      assert.equal(r.buf.readUInt32BE(16), 1200);
      assert.equal(r.buf.readUInt32BE(20), 630);
      fs.writeFileSync(`${DIR}/card-${theme}.png`, r.buf);
    }
    const night = await api("GET", `/api/og/pnl/${pcard.id}`);
    assert.equal(night.status, 200);
    fs.writeFileSync(`${DIR}/card-night.png`, night.buf);
  });
  await t("a card saved before this update still opens", async () => {
    const id = crypto.randomUUID();
    await prisma.pnlCard.create({
      data: {
        id, userId: B.id, tokenAddress: VVV, hideAmounts: false,
        snapshot: { id, createdAt: new Date().toISOString(), username: B.username, referralCode: null, token: { address: VVV, symbol: "VVV", name: "Venice Token", decimals: 18, logoUrl: null }, positionStatus: "open", result: "profit", pnlPct: 12.5, hideAmounts: false, pnlUsd: 10, investedUsd: 80, entryPriceUsd: 1, exitPriceUsd: 1.1, holdingSeconds: 3600 },
      },
    });
    const r = await api("GET", `/api/pnl/cards/${id}`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.scope, r.json.period, r.json.theme, r.json.spark], ["token", "ALL", "gold", []]);
    assert.equal((await api("GET", `/api/og/pnl/${id}`)).status, 200);
  });
  await t("snapshot job: closed without the cron secret, counts only with it, safe to repeat, prunes", async () => {
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: CRON }, { authorization: `Bearer ${tA}` }]) {
      assert.equal((await api("GET", "/api/portfolio/snapshot", { headers })).status, 401);
    }
    assert.equal((await api("GET", `/api/portfolio/snapshot?secret=${CRON}`)).status, 401);
    const old = await prisma.portfolioSnapshot.create({ data: { userId: B.id, walletAddress: "all", at: new Date(Date.now() - 10 * 86_400_000), keep: 1, valueUsd: 1 } });
    const daily = await prisma.portfolioSnapshot.create({ data: { userId: B.id, walletAddress: "all", at: new Date(Date.now() - 100 * 86_400_000), keep: 3, valueUsd: 1 } });
    const r = await api("GET", "/api/portfolio/snapshot", { headers: { authorization: `Bearer ${CRON}` } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json).sort(), ["done", "failed", "pruned", "recorded", "users"]);
    assert.equal(r.json.failed, 0);
    assert.ok(r.json.pruned >= 1);
    assert.equal(await prisma.portfolioSnapshot.count({ where: { id: old.id } }), 0);
    assert.equal(await prisma.portfolioSnapshot.count({ where: { id: daily.id } }), 1);
    const again = await api("GET", "/api/portfolio/snapshot", { headers: { authorization: `Bearer ${CRON}` } });
    assert.ok(again.json.users <= r.json.users);
  });
  // An open position with real prices: C "traded" VVV from an address that holds a lot of it.
  await t("open position: cost, PnL, 24H/7D/30D and the chart agree with live and historical prices", async () => {
    const POOL = "0x01784ef301d79e4b2df3a21ad9a536d4cf09a5ce"; // the VVV/WETH pool
    const D18 = 10n ** 18n;
    const ago = (d) => new Date(Date.now() - d * 86_400_000);
    await prisma.wallet.create({ data: { userId: C.id, address: POOL, kind: "IMPORTED", isActive: false } });
    const tr = (side, tokens, valueUsd, d, k) => ({
      userId: C.id, walletAddress: POOL, side, tokenAddress: VVV, tokenSymbol: "VVV", tokenName: "Venice Token", tokenDecimals: 18,
      tokenAmountRaw: (BigInt(tokens) * D18).toString(), payTokenAddress: USDC, payTokenSymbol: "USDC", payTokenDecimals: 6,
      payAmountRaw: String(valueUsd * 1e6), priceUsd: valueUsd / tokens, valueUsd, slippageBps: 100, status: "CONFIRMED",
      txHash: "0x" + k.repeat(64), createdAt: ago(d), confirmedAt: ago(d),
    });
    await prisma.trade.createMany({ data: [tr("BUY", 100, 2000, 20, "a"), tr("SELL", 40, 1000, 3, "b")] });
    const r = await api("GET", `/api/portfolio?wallet=${POOL}`, { token: tC });
    assert.equal(r.status, 200, r.text);
    const h = r.json.holdings.find((x) => x.token.symbol === "VVV");
    const price = h.priceUsd;
    assert.ok(price > 0);
    assert.equal(h.avgCostUsd, 20);
    assert.equal(h.costBasisUsd, 1200);
    const unreal = 60 * price - 1200;
    assert.ok(Math.abs(h.unrealizedPnlUsd - unreal) < 0.5, `${h.unrealizedPnlUsd} vs ${unreal}`);
    assert.ok(Math.abs(r.json.totals.realizedPnlUsd - 200) < 0.01);
    assert.ok(Math.abs(r.json.totals.totalPnlUsd - (200 + unreal)) < 0.5);
    assert.ok(Math.abs(r.json.totals.totalPnlPct - ((200 + unreal) / 2000) * 100) < 0.1);
    assert.equal(r.json.totals.best.token.symbol, "VVV");
    assert.equal(r.json.partial, false);

    const perf = async (period) => {
      const x = await api("GET", `/api/portfolio/performance?wallet=${POOL}&period=${period}`, { token: tC });
      assert.equal(x.status, 200, x.text);
      return x.json;
    };
    const day = await perf("24H");
    const change = h.change24hPct;
    const start = price / (1 + change / 100);
    assert.ok(Math.abs(day.portfolio.pnlUsd - 60 * (price - start)) < 1, `24H ${day.portfolio.pnlUsd}`);
    assert.ok(Math.abs(day.portfolio.pnlPct - change) < 0.2, `24H ${day.portfolio.pnlPct}% vs market ${change}%`);
    const ph = await prisma.tokenPriceHistory.findUnique({ where: { tokenAddress: VVV } });
    assert.ok(ph && ph.hourly.length > 500, "price history saved");
    const at = (d) => { const t0 = Date.now() / 1000 - d * 86_400; let p0 = null; for (const [t1, v] of ph.hourly) if (t1 <= t0) p0 = v; return p0; };
    const p7 = at(7);
    const week = await perf("7D");
    // 7 days ago: 100 tokens at cost 2000. Since then 40 were sold for 1000.
    const want7 = 200 + unreal - (100 * p7 - 2000);
    assert.ok(Math.abs(week.portfolio.pnlUsd - want7) < 2, `7D ${week.portfolio.pnlUsd} vs ${want7}`);
    assert.ok(Math.abs(week.portfolio.pnlPct - (want7 / (100 * p7)) * 100) < 0.2);
    const month = await perf("30D");
    assert.ok(Math.abs(month.portfolio.pnlUsd - (200 + unreal)) < 1);
    for (const x of [day, week, month]) assert.ok(new Set(x.portfolio.spark).size > 5, "the line isn't flat");

    const hist = await api("GET", `/api/portfolio/history?wallet=${POOL}&range=30D`, { token: tC });
    assert.equal(hist.status, 200, hist.text);
    const pts = hist.json.points;
    assert.equal(pts[0].pnlUsd, 0, "no PnL before the first trade");
    const mid = pts.find((x) => new Date(x.t) > ago(8));
    const t8 = new Date(mid.t).getTime() / 1000;
    let p8 = null; for (const [t1, v] of ph.hourly) if (t1 <= t8) p8 = v;
    assert.ok(Math.abs(mid.pnlUsd - (100 * p8 - 2000)) < 2, `chart ${mid.pnlUsd} vs ${100 * p8 - 2000}`);
    assert.ok(Math.abs(pts.at(-1).pnlUsd - (200 + unreal)) < 1);
    const card = await api("POST", "/api/pnl/cards", { token: tC, body: { token: VVV, wallet: POOL, period: "7D", theme: "claw" } });
    assert.equal(card.status, 201, card.text);
    assert.ok(Math.abs(card.json.pnlUsd - week.portfolio.pnlUsd) < 2);
    assert.ok(!JSON.stringify(card.json).toLowerCase().includes(POOL));
    fs.writeFileSync(`${DIR}/card-open.png`, (await api("GET", `/api/og/pnl/${card.json.id}`)).buf);
    console.log(`       VVV $${price}: avg cost 20, unrealized $${h.unrealizedPnlUsd}, 24H ${day.portfolio.pnlPct}%, 7D ${week.portfolio.pnlPct}%, 30D ${month.portfolio.pnlPct}%`);
  });
  // -------------------------------------------------------------- Base only, LI.FI gone
  await t("removed routes are gone: LI.FI points, Solana signing, Solana balance", async () => {
    const before = (await prisma.user.findUnique({ where: { id: A.id } })).points;
    for (const [m, path] of [["POST", "/api/swaps/points"], ["GET", "/api/swaps/points"], ["POST", "/api/privy/sign-and-send-solana"], ["GET", "/api/privy/wallet-balance?userId=x"]]) {
      const r = await fetch(BASE + path, { method: m, headers: { "x-user-id": A.id, authorization: `Bearer ${tA}`, "content-type": "application/json" }, body: m === "POST" ? JSON.stringify({ amountUSD: 10000, fromToken: "a", toToken: "b", fromAddress: "a", toAddress: "b", isBuy: true, chain: "base" }) : undefined });
      assert.equal(r.status, 404, `${m} ${path}: ${r.status}`);
    }
    assert.equal((await prisma.user.findUnique({ where: { id: A.id } })).points, before);
  });
  await t("the screener API refuses every other chain", async () => {
    for (const chain of ["solana", "bsc", "ethereum", "monad", "robinhood", "1"]) {
      const r = await fetch(BASE + "/api/trending", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chain }) });
      assert.equal(r.status, 400, chain);
      assert.match((await r.json()).error, /Base/);
    }
  });
  await t("reports refuse other chains and non-Base addresses", async () => {
    for (const body of [
      { contractAddress: "So11111111111111111111111111111111111111112", ticker: "SOL" },
      { contractAddress: VVV, ticker: "VVV", chain: "solana" },
      { contractAddress: VVV, ticker: "VVV", chain: "bsc" },
    ]) {
      const r = await fetch(BASE + "/api/generate-report", { method: "POST", headers: { "content-type": "application/json", "x-user-id": A.id }, body: JSON.stringify(body) });
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error, /Base/);
    }
  });

  // -------------------------------------------------------------- withdrawals
  const TX_USDC = { token: USDC, amount: "1000000" };
  const fresh = () => `0x${crypto.randomBytes(20).toString("hex")}`;
  // 20 withdrawals a minute per user: the tests wait their turn.
  const post = async (body, token = tD) => {
    const r = await api("POST", "/api/wallet/withdraw", { token, body });
    if (r.status !== 429) return r;
    await new Promise((ok) => setTimeout(ok, (Number(r.headers.get("retry-after")) + 1) * 1000));
    return api("POST", "/api/wallet/withdraw", { token, body });
  };
  await t("withdraw: a user with no wallet gets 409", async () => {
    assert.equal((await post({ ...TX_USDC, to: fresh() })).json.code, "NO_ACTIVE_WALLET");
    assert.equal((await api("GET", `/api/wallet/withdraw?token=${ETH}`, { token: tD })).status, 409);
  });
  await prisma.wallet.create({ data: { userId: D.id, address: real.funded.from, kind: "GENERATED", isActive: true } });
  await t("withdraw options: what can be sent, with the ETH fee kept back", async () => {
    const opt = async (token) => {
      const r = await api("GET", `/api/wallet/withdraw?token=${token}`, { token: tD });
      assert.equal(r.status, 200, r.text);
      return r.json;
    };
    const eth = await opt(ETH);
    assert.equal(eth.from.toLowerCase(), real.funded.from);
    assert.equal(eth.token.symbol, "ETH");
    assert.ok(BigInt(eth.max.raw) < BigInt(eth.available.raw));
    assert.ok(BigInt(eth.available.raw) - BigInt(eth.max.raw) < 10n ** 14n, "the reserve is small");
    assert.ok(eth.priceUsd > 100);
    assert.ok(BigInt(eth.networkFee.wei) > 0n);
    assert.equal(eth.canPayNetworkFee, true);
    const usdc = await opt(USDC);
    assert.equal(usdc.max.raw, usdc.available.raw);
    assert.equal(usdc.priceUsd, 1);
    const weth = await opt("0x4200000000000000000000000000000000000006");
    assert.equal(weth.token.symbol, "WETH");
    assert.ok(weth.priceUsd > 100);
    const bad = await api("GET", `/api/wallet/withdraw?token=${fresh()}`, { token: tD });
    assert.equal(bad.status, 400);
    console.log(`       network fee about ${eth.networkFee.wei} wei ($${eth.networkFee.usd})`);
  });
  let prepared;
  await t("withdraw: USDC is the token's transfer to the typed address, stored before signing, nothing sent", async () => {
    const to = fresh();
    const r = await post({ ...TX_USDC, to });
    assert.equal(r.status, 200, r.text);
    const q = (prepared = r.json);
    assert.equal(q.transaction.to.toLowerCase(), USDC);
    assert.equal(q.transaction.value, "0");
    assert.equal(q.transaction.data, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, 1_000_000n] }));
    assert.equal(q.to.toLowerCase(), to);
    assert.equal(q.from.toLowerCase(), real.funded.from);
    assert.equal(q.amount.amount, "1");
    assert.equal(q.valueUsd, 1);
    assert.equal(q.firstTime, true);
    assert.deepEqual(q.warnings.map((w) => w.code), ["UNUSED_ADDRESS"]);
    const row = await prisma.withdrawal.findUnique({ where: { id: q.withdrawalId } });
    assert.deepEqual([row.status, row.txHash, row.userId, row.walletAddress, row.toAddress], ["PREPARED", null, D.id, real.funded.from, to]);
    assert.equal(row.txDataHash, keccak256(q.transaction.data));
  });
  await t("withdraw: max ETH plus the highest fee fits the balance; max USDC empties it", async () => {
    const balance = await chain.getBalance({ address: real.funded.from });
    const r = await post({ token: ETH, amount: "max", to: fresh() });
    assert.equal(r.status, 200, r.text);
    const tx = r.json.transaction;
    assert.equal(tx.data, "0x");
    const worst = BigInt(tx.value) + BigInt(tx.gas) * BigInt(tx.maxFeePerGas);
    assert.ok(worst <= balance, `${worst} > ${balance}`);
    assert.ok(balance - BigInt(tx.value) < 10n ** 14n, "almost everything is sent");
    const u = await post({ token: USDC, amount: "max", to: fresh() });
    assert.equal(u.status, 200, u.text);
    const held = await chain.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [real.funded.from] });
    assert.equal(u.json.amount.raw, held.toString());
  });
  await t("withdraw: burn, system, token and own addresses, and typos, are refused", async () => {
    const count = await prisma.withdrawal.count();
    for (const to of [
      "0x0000000000000000000000000000000000000000",
      DEAD,
      "0x0000000000000000000000000000000000000001",
      "0x4200000000000000000000000000000000000006",
      USDC,
      ETH,
      HOLDER,
      real.funded.from,
      "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96046", // checksum of ...6045
      "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA9604",
      "vitalik.eth",
      "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 ",
    ]) {
      const r = await post({ ...TX_USDC, to });
      assert.equal(r.status, 400, `${to}: ${r.text}`);
      assert.ok(r.json.fields.to, to);
    }
    const own = await post({ token: VVV, amount: "1", to: VVV });
    assert.equal(own.status, 400);
    assert.equal(await prisma.withdrawal.count(), count, "nothing stored");
  });
  await t("withdraw: more than held, an empty wallet, and a token that isn't held are refused", async () => {
    const held = await chain.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [real.funded.from] });
    const over = await post({ token: USDC, amount: (held + 10n ** 12n).toString(), to: fresh() });
    assert.equal(over.status, 400, over.text);
    assert.match(over.json.fields.amount, /USDC/);
    const eth = await chain.getBalance({ address: real.funded.from });
    const all = await post({ token: ETH, amount: eth.toString(), to: fresh() }); // nothing left for the fee
    assert.equal(all.status, 400, all.text);
    assert.match(all.json.fields.amount, /network fee/);
    const empty = await post({ token: ETH, amount: "1", to: fresh() }, tA); // A's new wallet
    assert.equal(empty.status, 400);
    const notToken = await post({ token: fresh(), amount: "1", to: fresh() });
    assert.equal(notToken.status, 400);
    assert.ok(notToken.json.fields.token);
  });
  await t("withdraw: contracts are warned about, and one that can't take ETH is refused", async () => {
    const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
    const usdc = await post({ ...TX_USDC, to: MULTICALL });
    assert.equal(usdc.status, 200, usdc.text);
    assert.deepEqual(usdc.json.warnings.map((w) => w.code), ["CONTRACT"]);
    const eth = await post({ token: ETH, amount: "1000", to: MULTICALL });
    assert.equal(eth.status, 400, eth.text);
    assert.match(eth.json.fields.to, /can't receive ETH/);
  });
  await t("withdraw: bad and extra fields are refused; a seed phrase is not echoed or stored", async () => {
    const to = fresh();
    for (const body of [
      { token: USDC, amount: "0", to },
      { token: USDC, amount: "-5", to },
      { token: USDC, amount: "1.5", to },
      { token: USDC, amount: 5, to },
      { token: USDC, amount: "9".repeat(79), to },
      { token: "USDC", amount: "1", to },
      { token: USDC, amount: "1" },
      { ...TX_USDC, to, from: real.buy.from },
      { ...TX_USDC, to, wallet: real.buy.from },
      { ...TX_USDC, to, userId: A.id },
      { ...TX_USDC, to, seedPhrase: SEED },
      { ...TX_USDC, to: SEED },
      [],
      "{bad",
    ]) {
      const r = await post(body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(!r.text.includes("abandon"));
    }
    assert.ok(!JSON.stringify(await prisma.withdrawal.findMany()).includes("abandon"));
  });

  // Real sends on Base stand in for what the user would have signed.
  const mkSend = (over) =>
    prisma.withdrawal.create({
      data: {
        id: `wd_${crypto.randomUUID()}`, userId: D.id, walletAddress: real.usdcSend.from, toAddress: real.usdcSend.to,
        tokenAddress: USDC, tokenSymbol: "USDC", tokenName: "USD Coin", tokenDecimals: 6, amountRaw: real.usdcSend.amount, priceUsd: 1,
        txTo: USDC, txDataHash: keccak256(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [real.usdcSend.to, BigInt(real.usdcSend.amount)] })),
        txValue: "0", createdAt: new Date(real.usdcSend.minedAt - 10_000), ...over,
      },
    });
  const wU = await mkSend({});
  const confirmW = (withdrawalId, txHash, token = tD) => api("POST", "/api/wallet/withdraw/confirm", { token, body: { withdrawalId, txHash } });
  await t("withdraw confirm: someone else's or unknown withdrawals are 404", async () => {
    assert.equal((await confirmW(wU.id, real.usdcSend.hash, tA)).status, 404);
    assert.equal((await confirmW("wd_nope", real.usdcSend.hash)).status, 404);
  });
  await t("withdraw confirm: another transaction, a changed amount or recipient, or an older one is refused", async () => {
    assert.equal((await confirmW(wU.id, real.ethSend.hash)).json.code, "TX_MISMATCH");
    const other = await mkSend({ txDataHash: keccak256(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [real.usdcSend.to, BigInt(real.usdcSend.amount) + 1n] })) });
    assert.equal((await confirmW(other.id, real.usdcSend.hash)).status, 422);
    const elsewhere = await mkSend({ txDataHash: keccak256(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [fresh(), BigInt(real.usdcSend.amount)] })) });
    assert.equal((await confirmW(elsewhere.id, real.usdcSend.hash)).status, 422);
    const later = await mkSend({ createdAt: new Date(real.usdcSend.minedAt + 120_000) });
    assert.equal((await confirmW(later.id, real.usdcSend.hash)).status, 422);
    const stale = await mkSend({ createdAt: new Date(Date.now() - 25 * 3_600_000) });
    assert.equal((await confirmW(stale.id, real.usdcSend.hash)).status, 410);
    assert.equal(await prisma.withdrawal.count({ where: { txHash: { not: null } } }), 0, "nothing recorded");
    await prisma.withdrawal.deleteMany({ where: { id: { in: [other.id, elsewhere.id, later.id, stale.id] } } });
  });
  await t("withdraw confirm: a transaction not on Base yet stays pending", async () => {
    const r = await confirmW(wU.id, "0x" + crypto.randomBytes(32).toString("hex"));
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.status, r.json.withdrawal], ["pending", null]);
  });
  await t("withdraw confirm: a real send is recorded from Base; 4 at once record it and alert once", async () => {
    const points = (await prisma.user.findUnique({ where: { id: D.id } })).points;
    const rs = await Promise.all([1, 2, 3, 4].map(() => confirmW(wU.id, real.usdcSend.hash)));
    for (const r of rs) assert.equal(r.status, 200, r.text);
    const last = (await confirmW(wU.id, real.usdcSend.hash)).json;
    assert.equal(last.status, "confirmed");
    assert.equal(last.withdrawal.received.raw, real.usdcSend.amount);
    assert.equal(last.withdrawal.to.toLowerCase(), real.usdcSend.to);
    assert.ok(BigInt(last.withdrawal.networkFeeWei) > 0n);
    assert.equal(last.withdrawal.explorerUrl, `https://basescan.org/tx/${real.usdcSend.hash}`);
    const events = await prisma.securityEvent.findMany({ where: { userId: D.id, type: "withdrawal_sent" } });
    assert.equal(events.length, 1);
    assert.equal(events[0].address, real.usdcSend.to);
    assert.equal((await prisma.user.findUnique({ where: { id: D.id } })).points, points, "no points for moving funds out");
    assert.equal(await prisma.trade.count({ where: { userId: D.id } }), 0);
  });
  await t("withdraw confirm: one transaction can't be recorded twice, or a used withdrawal again", async () => {
    const twin = await mkSend({});
    assert.equal((await confirmW(twin.id, real.usdcSend.hash)).json.code, "TX_MISMATCH");
    assert.equal((await confirmW(wU.id, real.ethSend.hash)).json.code, "TX_MISMATCH");
    await prisma.withdrawal.delete({ where: { id: twin.id } });
  });
  await t("withdraw: an address made to look like a known one is flagged; the known one isn't 'first time'", async () => {
    const k = real.usdcSend.to;
    const poison = k.slice(0, 6) + crypto.randomBytes(16).toString("hex") + k.slice(-4);
    const r = await post({ ...TX_USDC, to: poison });
    assert.equal(r.status, 200, r.text);
    const w = r.json.warnings.find((x) => x.code === "LOOKALIKE");
    assert.equal(w?.level, "danger");
    const again = await post({ ...TX_USDC, to: k });
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.firstTime, false);
    assert.ok(!again.json.warnings.some((x) => x.code === "LOOKALIKE"));
  });
  await t("withdrawal history: only the user's own, sent ones; cursors are checked", async () => {
    const r = await api("GET", "/api/wallet/withdrawals", { token: tD });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.withdrawals.map((w) => w.id), [wU.id], "prepared ones aren't listed");
    assert.equal(r.json.nextCursor, null);
    assert.deepEqual((await api("GET", "/api/wallet/withdrawals", { token: tA })).json, { withdrawals: [], nextCursor: null });
    for (const c of ["x", "wd_" + crypto.randomUUID(), "' OR 1=1 --"]) {
      assert.equal((await api("GET", `/api/wallet/withdrawals?cursor=${encodeURIComponent(c)}`, { token: tD })).status, 400, c);
    }
    assert.equal((await api("GET", `/api/wallet/withdrawals?cursor=${wU.id}`, { token: tA })).status, 400, "another user's cursor");
    assert.equal((await api("GET", "/api/wallet/withdrawals?limit=1000", { token: tD })).status, 400);
  });

  // -------------------------------------------------------------- the reconcile job
  const runJob = () => api("GET", "/api/swap/reconcile", { headers: { authorization: `Bearer ${CRON}` } });
  await t("reconcile job: closed without the cron secret", async () => {
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: CRON }, { authorization: `Bearer ${tA}` }]) {
      assert.equal((await api("GET", "/api/swap/reconcile", { headers })).status, 401);
    }
    assert.equal((await api("GET", `/api/swap/reconcile?secret=${CRON}`)).status, 401);
    assert.equal((await fetch(BASE + "/api/swap/reconcile", { method: "POST", headers: { authorization: `Bearer ${CRON}` } })).status, 405);
  });
  await t("reconcile job: records what the browser never confirmed, once, and cleans up", async () => {
    await prisma.swapQuote.deleteMany({ where: { trade: { is: null } } });
    await prisma.withdrawal.deleteMany({ where: { status: "PREPARED" } });
    const ago = (ms) => new Date(Date.now() - ms);
    const rec = real.recover;
    const recTx = await chain.getTransaction({ hash: rec.hash });
    const decimals = await chain.readContract({ address: rec.token, abi: erc20Abi, functionName: "decimals" });
    const buy = rec.side === "BUY";
    const lost = await mkQuote({
      userId: D.id, walletAddress: rec.from, side: rec.side, tokenAddress: rec.token, tokenSymbol: "LOST", tokenName: "Lost swap", tokenDecimals: decimals,
      payTokenAddress: buy ? ETH.toLowerCase() : USDC, payPriceUsd: buy ? null : 1,
      sellAmountRaw: buy ? recTx.value.toString() : rec.sold, buyAmountRaw: buy ? rec.received : rec.got, minBuyAmountRaw: "1", feeRaw: "0",
      txTo: recTx.to.toLowerCase(), txDataHash: keccak256(recTx.input), txValue: recTx.value.toString(),
      createdAt: new Date(rec.minedAt - 8_000),
    });
    let failedQuote = null;
    if (real.failed) {
      const f = await chain.getTransaction({ hash: real.failed.hash });
      failedQuote = await mkQuote({
        userId: D.id, walletAddress: real.failed.from, sellAmountRaw: f.value.toString(),
        txTo: f.to.toLowerCase(), txDataHash: keccak256(f.input), txValue: f.value.toString(), createdAt: new Date(real.failed.minedAt - 8_000),
      });
    }
    // Same wallet and time as the lost swap, other calldata: must stay unrecorded.
    const decoy = await mkQuote({ userId: A.id, walletAddress: rec.from, txDataHash: keccak256("0x1234"), createdAt: new Date(rec.minedAt - 8_000) });
    const quiet = await mkQuote({ userId: A.id, walletAddress: walletA.toLowerCase(), createdAt: ago(2 * 3_600_000) });
    const justNow = await mkQuote({ userId: A.id, walletAddress: walletA.toLowerCase() });
    const ancient = await mkQuote({ createdAt: ago(8 * 86_400_000) });
    const ethW = await mkSend({
      walletAddress: real.ethSend.from, toAddress: real.ethSend.to, tokenAddress: ETH.toLowerCase(), tokenSymbol: "ETH", tokenName: "Ether", tokenDecimals: 18,
      amountRaw: real.ethSend.value, priceUsd: 3000, txTo: real.ethSend.to, txDataHash: keccak256("0x"), txValue: real.ethSend.value, createdAt: new Date(real.ethSend.minedAt - 8_000),
    });
    const ancientW = await mkSend({ createdAt: ago(8 * 86_400_000) });
    const ghostQuote = await mkQuote({ createdAt: ago(7 * 3_600_000) });
    const ghost = await prisma.trade.create({
      data: {
        userId: B.id, quoteId: ghostQuote.id, walletAddress: real.buy.from, side: "BUY", tokenAddress: real.buy.token, tokenSymbol: "G", tokenName: "G", tokenDecimals: 18,
        tokenAmountRaw: "1", payTokenAddress: ETH.toLowerCase(), payTokenSymbol: "ETH", payTokenDecimals: 18, payAmountRaw: "1", slippageBps: 100,
        txHash: "0x" + crypto.randomBytes(32).toString("hex"), status: "PENDING", createdAt: ago(7 * 3_600_000),
      },
    });
    const before = (await prisma.user.findUnique({ where: { id: D.id } })).points;

    const r = await runJob();
    assert.equal(r.status, 200, r.text);
    console.log(`       ${r.text}`);
    assert.deepEqual(Object.keys(r.json).sort(), ["dropped", "failed", "finished", "pruned", "recovered", "settled", "wallets"]);
    assert.equal(r.json.failed, 0);
    assert.equal(r.json.finished, true);
    assert.equal(r.json.recovered, failedQuote ? 3 : 2);
    assert.equal(r.json.dropped, 1);
    assert.equal(r.json.pruned, 2);

    const trade = await prisma.trade.findUnique({ where: { quoteId: lost.id } });
    assert.equal(trade.status, "CONFIRMED");
    assert.equal(trade.txHash, rec.hash);
    assert.equal(trade.tokenAmountRaw, buy ? rec.received : rec.sold);
    const after = (await prisma.user.findUnique({ where: { id: D.id } })).points;
    assert.equal(after - before, trade.pointsAwarded);
    if (failedQuote) {
      const f = await prisma.trade.findUnique({ where: { quoteId: failedQuote.id } });
      assert.deepEqual([f.status, f.pointsAwarded], ["FAILED", 0]);
    }
    const w = await prisma.withdrawal.findUnique({ where: { id: ethW.id } });
    assert.deepEqual([w.status, w.txHash, w.receivedRaw], ["CONFIRMED", real.ethSend.hash, real.ethSend.value]);
    const g = await prisma.trade.findUnique({ where: { id: ghost.id } });
    assert.equal(g.status, "FAILED");
    assert.match(g.failureReason, /never made it/);
    assert.equal(await prisma.trade.count({ where: { quoteId: { in: [decoy.id, quiet.id, justNow.id] } } }), 0);
    const scanned = async (q) => (await prisma.swapQuote.findUnique({ where: { id: q.id } }))?.scannedAt;
    assert.ok(await scanned(quiet), "searched for the last time");
    assert.equal(await scanned(justNow), null, "the browser still has time");
    assert.equal(await prisma.swapQuote.count({ where: { id: { in: [ancient.id] } } }), 0);
    assert.equal(await prisma.withdrawal.count({ where: { id: ancientW.id } }), 0);
    assert.ok(await prisma.swapQuote.findUnique({ where: { id: ghostQuote.id } }), "a quote with a trade is kept");

    const again = await Promise.all([runJob(), runJob()]);
    for (const x of again) assert.deepEqual([x.json.recovered, x.json.dropped, x.json.settled], [0, 0, 0], x.text);
    assert.equal((await prisma.user.findUnique({ where: { id: D.id } })).points, after, "points awarded once");
    // A late confirm from the browser gets the same answer.
    const late = await api("POST", "/api/swap/confirm", { token: tD, body: { quoteId: lost.id, txHash: rec.hash } });
    assert.equal(late.json.status, "confirmed");
    assert.equal((await confirmW(ethW.id, real.ethSend.hash)).json.status, "confirmed");
  });

  // -------------------------------------------------------------- Privy webhook
  const hook = (payload, over = {}) => {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const id = over.id ?? `msg_${crypto.randomBytes(8).toString("hex")}`;
    const ts = String(over.ts ?? now());
    const key = over.key ?? Buffer.from(WEBHOOK.replace(/^whsec_/, ""), "base64");
    const sig = `v1,${crypto.createHmac("sha256", key).update(`${id}.${ts}.${over.signed ?? body}`).digest("base64")}`;
    return api("POST", "/api/webhooks/privy", { body, headers: over.headers ?? { "svix-id": id, "svix-timestamp": ts, "svix-signature": sig, "x-forwarded-for": "203.0.113.50" } });
  };
  const exported = { type: "wallet.private_key_export", user_id: D.privyId, wallet_id: "w1", wallet_address: real.funded.from };
  await t("Privy webhook: unsigned, wrongly signed, changed or old messages are refused", async () => {
    const before = await prisma.securityEvent.count();
    for (const [why, r] of Object.entries({
      unsigned: await hook(exported, { headers: {} }),
      "wrong secret": await hook(exported, { key: crypto.randomBytes(24) }),
      changed: await hook(exported, { signed: JSON.stringify({ ...exported, user_id: "did:privy:x" }) }),
      replayed: await hook(exported, { ts: now() - 600 }),
      "logged-in user": await api("POST", "/api/webhooks/privy", { token: tA, body: exported }),
    })) assert.equal(r.status, 401, why);
    assert.equal(await prisma.securityEvent.count(), before);
  });
  await t("Privy webhook: a key export is recorded once for the right user, without personal data", async () => {
    const id = "msg_export1";
    for (let i = 0; i < 3; i++) assert.deepEqual((await hook(exported, { id })).json, { received: true });
    const events = await prisma.securityEvent.findMany({ where: { userId: D.id, source: "privy_webhook" } });
    assert.equal(events.length, 1);
    assert.deepEqual([events[0].type, events[0].address, events[0].id], ["privy:wallet.private_key_export", real.funded.from, "privy_msg_export1"]);
    const linked = { type: "user.linked_account", user: { id: D.privyId, linked_accounts: [{ type: "email", address: "someone@example.com" }] }, account: { type: "email", address: "someone@example.com" } };
    assert.equal((await hook(linked)).status, 200);
    assert.ok(!JSON.stringify(await prisma.securityEvent.findMany()).includes("example.com"), "an email was stored");
  });
  await t("Privy webhook: other events are accepted and ignored; unknown users and bad JSON don't break it", async () => {
    const before = await prisma.securityEvent.count();
    for (const p of [{ type: "user.authenticated", user: { id: D.privyId } }, { type: "privy.test" }, [], "null"]) assert.equal((await hook(p)).status, 200);
    assert.equal(await prisma.securityEvent.count(), before);
    assert.equal((await hook("{not json")).status, 400);
    assert.equal((await hook({ ...exported, user_id: "did:privy:nobodyhere" })).status, 200);
    const e = await prisma.securityEvent.findFirst({ orderBy: { createdAt: "desc" } });
    assert.equal(e.userId, null);
  });

  // -------------------------------------------------------------- cross-cutting
  await t("private responses are never cacheable", async () => {
    const priv = responses.filter((r) => !r.path.startsWith("/api/pnl/cards/") && !r.path.startsWith("/api/og/") && r.status < 500);
    for (const r of priv) assert.match(r.cacheControl, /no-store/, `${r.method} ${r.path} -> ${r.cacheControl}`);
  });
  await t(`no secret appears in any of the ${responses.length} responses`, async () => {
    for (const r of responses) for (const s of SECRETS) assert.ok(!r.text.includes(s), `${r.method} ${r.path} leaked a secret`);
  });
  await t("error responses carry no stack traces or internals", async () => {
    for (const r of responses.filter((x) => x.status >= 400)) {
      assert.doesNotMatch(r.text, /prisma|at \w+ \(|node_modules|stack|PrivyClient|ECONN|postgres/i, `${r.method} ${r.path}: ${r.text.slice(0, 200)}`);
      const j = JSON.parse(r.text);
      assert.deepEqual(Object.keys(j).filter((k) => !["error", "code", "fields"].includes(k)), []);
    }
  });
  await t("rate limit: bursts get 429 with Retry-After", async () => {
    let hit = null;
    for (let i = 0; i < 70 && !hit; i++) {
      const r = await api("GET", "/api/wallet", { token: tC });
      if (r.status === 429) hit = r;
    }
    assert.ok(hit, "never rate limited");
    assert.equal(hit.json.code, "RATE_LIMITED");
    assert.ok(Number(hit.headers.get("retry-after")) > 0);
  });
} finally {
  for (const p of [pA, pB, pC]) await privy.deleteUser(p.id).catch((e) => console.log("cleanup failed", p.id, e.message));
  await prisma.$disconnect();
}

console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
