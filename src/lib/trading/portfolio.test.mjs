// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPnlCardRequestSchema, walletBalancesQuerySchema } from "../contracts/trading.ts";
import { portfolioHistoryQuerySchema, portfolioQuerySchema } from "../contracts/portfolio.ts";
import { TIERS, avatarFor, tierOf } from "../points/tiers.ts";

process.env.RAPTORX_ENV ??= "test";
const { POPULAR_BASE_TOKENS, isPopularToken, looksLikeSpam, parseAlchemyBalances } = await import("./holdings.ts");
const { parseCandles, plausible } = await import("./priceHistory.ts");
const { embeddedEthereumWallets, externalEthereumWallets } = await import("./wallets.ts");

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const wallet = (over) => ({ type: "wallet", chainType: "ethereum", walletClientType: "metamask", address: A, ...over });

test("outside wallets: only linked Ethereum wallets, never Privy's own, never another chain", () => {
  const list = externalEthereumWallets([
    wallet({}),
    wallet({ walletClientType: "privy", address: B }),
    wallet({ walletClientType: "privy-v2", address: B }),
    wallet({ chainType: "solana", address: "8B8cVjo3H5kYm4rHHVGbrPF6uDU4UtdwTJ4vgnZRRuQ" }),
    wallet({ address: "not-an-address" }),
    { type: "email", address: "someone@example.com" },
    null,
  ]);
  assert.deepEqual(list, [{ address: A.toLowerCase(), client: "metamask" }]);
});

test("outside wallets are not trading wallets", () => {
  assert.deepEqual(embeddedEthereumWallets([wallet({})]), []);
});

test("an odd wallet client name is dropped, not shown", () => {
  assert.equal(externalEthereumWallets([wallet({ walletClientType: "<img src=x>" })])[0].client, null);
  assert.equal(externalEthereumWallets([wallet({ walletClientType: "unknown" })])[0].client, null);
});

test("the same outside wallet linked twice is listed once", () => {
  assert.equal(externalEthereumWallets([wallet({}), wallet({ address: A.toLowerCase() })]).length, 1);
});

test("portfolio queries accept only all or an address, and no extra fields", () => {
  assert.equal(portfolioQuerySchema.parse({}).wallet, "all");
  assert.equal(portfolioQuerySchema.parse({ wallet: A }).wallet, A.toLowerCase());
  for (const bad of ["0x1", "someone", "", "ALL; DROP TABLE"]) assert.equal(portfolioQuerySchema.safeParse({ wallet: bad }).success, false);
  assert.equal(portfolioQuerySchema.safeParse({ userId: "x" }).success, false);
  assert.equal(portfolioHistoryQuerySchema.parse({}).range, "30D");
  assert.equal(portfolioHistoryQuerySchema.safeParse({ range: "1Y" }).success, false);
  assert.equal(walletBalancesQuerySchema.safeParse({ token: "0x1" }).success, false);
});

test("card requests: the old shape still works, scopes need the right token", () => {
  const old = createPnlCardRequestSchema.parse({ token: A, hideAmounts: true });
  assert.deepEqual(
    [old.scope, old.period, old.theme, old.wallet, old.hideAmounts, old.includeReferral],
    ["token", "ALL", "gold", "all", true, true],
  );
  assert.equal(createPnlCardRequestSchema.safeParse({}).success, false);
  assert.equal(createPnlCardRequestSchema.safeParse({ scope: "portfolio", token: A }).success, false);
  assert.equal(createPnlCardRequestSchema.parse({ scope: "portfolio", period: "7D", theme: "night" }).theme, "night");
  assert.equal(createPnlCardRequestSchema.safeParse({ scope: "portfolio", theme: "javascript:" }).success, false);
  assert.equal(createPnlCardRequestSchema.safeParse({ token: A, username: "someone else" }).success, false);
  assert.equal(createPnlCardRequestSchema.safeParse({ token: A, pnlPct: 9999 }).success, false);
});

test("scam token names are recognized, normal ones are not", () => {
  for (const [s, n] of [["USDC", "Visit usdc-claim.com to claim"], ["$ 1000", "t.me/freebase"], ["ETH", "https://eth.gift"], ["BASE", "Base Airdrop"], ["xyz.io", "Xyz"]]) {
    assert.equal(looksLikeSpam(s, n), true, `${s} ${n}`);
  }
  for (const [s, n] of [["VVV", "Venice Token"], ["BRETT", "Brett"], ["cbBTC", "Coinbase Wrapped BTC"], ["AIXBT", "aixbt by Virtuals"], ["WELL", "WELL"]]) {
    assert.equal(looksLikeSpam(s, n), false, `${s} ${n}`);
  }
});

test("Alchemy balances: only valid addresses with a balance", () => {
  const r = parseAlchemyBalances({
    tokenBalances: [
      { contractAddress: A, tokenBalance: "0x0000000000000000000000000000000000000000000000000000000000000001" },
      { contractAddress: B, tokenBalance: "0x0000" },
      { contractAddress: "0x1", tokenBalance: "0x1" },
      { contractAddress: A, tokenBalance: null },
      null,
    ],
    pageKey: "next",
  });
  assert.deepEqual(r, { tokens: [A.toLowerCase()], pageKey: "next" });
  assert.deepEqual(parseAlchemyBalances(null), { tokens: [], pageKey: null });
  assert.deepEqual(parseAlchemyBalances({ tokenBalances: "x" }), { tokens: [], pageKey: null });
});

test("price candles: closes only, oldest first; bad data gives nothing", () => {
  const ok = { data: { attributes: { ohlcv_list: [[200, 1, 2, 0.5, 1.5, 9], [100, 1, 2, 0.5, 1.2, 9], ["x", 1, 1, 1, 1], [300, 1, 1, 1, 0]] } } };
  assert.deepEqual(parseCandles(ok), [[100, 1.2], [200, 1.5]]);
  for (const bad of [null, {}, { data: null }, { data: { attributes: { ohlcv_list: "x" } } }]) assert.deepEqual(parseCandles(bad), []);
});

test("price candles of the pool's other token are refused", () => {
  assert.equal(plausible([[1, 24]], 24.4), true);
  assert.equal(plausible([[1, 1660]], 0.45), false);
  assert.equal(plausible([], 1), false);
  assert.equal(plausible([[1, 5]], null), true);
});

test("popular tokens are distinct addresses and leave out ETH and USDC", () => {
  const set = new Set(POPULAR_BASE_TOKENS.map((a) => a.toLowerCase()));
  assert.equal(set.size, POPULAR_BASE_TOKENS.length);
  assert.equal(isPopularToken("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), false);
  assert.equal(isPopularToken(POPULAR_BASE_TOKENS[0].toLowerCase()), true);
});

test("tiers follow the design's thresholds; avatars follow the username", () => {
  assert.deepEqual(TIERS.map((t) => t.min), [0, 10_000, 30_000, 60_000, 100_000]);
  assert.equal(tierOf(-5).key, "hatchling");
  assert.equal(tierOf(9_999).key, "hatchling");
  assert.equal(tierOf(57_450).key, "talon");
  assert.equal(tierOf(1e9).key, "apex");
  assert.equal(avatarFor("Raven8413"), "raven");
  assert.equal(avatarFor("Admin0000"), avatarFor("Admin0000"));
  assert.match(avatarFor("../../etc/passwd"), /^[a-z]+$/);
});
