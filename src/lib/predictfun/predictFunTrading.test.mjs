// Run with: npm test
// Predict.fun trading (2026-12-08 audit against dev.predict.fun and @predictdotfun/sdk 1.3.5): market orders priced
// like the SDK, the Kernel (Predict account) call layout, no Kernel call for a plain wallet, cancel = API removal,
// bounded transaction waits, 24 h sign-in, redeem calls and WON positions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { utils } from "ethers";

const { buildPredictFunMarketOrderAmounts, predictFunBookForOutcome, retainSignificantDigits, predictFunDecimalToWei } =
  await import("./predictFunMarketOrder.ts");
const { buildPredictFunLimitOrderAmounts, predictFunLimitPrice01FromCents } = await import("./predictFunLimitOrderAmounts.ts");
const { encodePredictFunKernelExecution, predictFunSmartAccountOrNull } = await import("./predictFunKernel.ts");
const {
  parsePredictFunOpenOrders,
  predictFunRemoveOrdersBody,
  readPredictFunRemoveResult,
  readPredictFunOrderState,
  pollPredictFunOrderState,
  predictFunOrderOutcomeName,
} = await import("./predictFunOpenOrders.ts");
const {
  waitForPredictFunTx,
  assertNoPendingPredictFunTx,
  PredictFunTxPendingError,
  rememberPendingPredictFunTx,
  readPendingPredictFunTx,
  friendlyPredictFunError,
  predictFunApiErrorText,
} = await import("./predictFunTx.ts");
const { isPredictFunJwtUsable, predictFunJwtExpiresAtMs } = await import("./jwtStorage.ts");
const { parsePredictFunApiErrorText } = await import("./parsePredictFunApiError.ts");
const { buildPredictFunRedeemCall } = await import("./predictFunRedeem.ts");
const { predictFunPositionRedeemEligible, readPredictFunWinningIndexSet } = await import("./parsePredictFunRedeem.ts");
const { buildPredictFunLimitOrder, buildPredictFunTypedData, hashPredictFunTypedData } = await import("./orderEip712.ts");

const thin = { asks: [[0.37, 80], [0.38, 10], [0.41, 500]], bids: [[0.33, 100], [0.32, 50], [0.2, 1000]] };
const frac = { asks: [[0.512, 3.21], [0.515, 12.5], [0.6, 40]], bids: [[0.508, 7.77], [0.5, 2.5], [0.45, 100]] };

test("market orders: amounts equal the SDK's getMarketOrderAmounts (vectors from the SDK run with ethers v6)", () => {
  const cases = [
    [{ side: "buy", book: thin, valueUsd: 25.5, slippageBps: 200 }, "25499660000000000000", "67539640000000000000", "370000000000000000"],
    [{ side: "sell", book: thin, shares: 120, slippageBps: 200 }, "120000000000000000000", "37632000000000000000", "328333333333333333"],
    // a $60 buy on a $32 book: the SDK sizes it to the book
    [{ side: "buy", book: frac, valueUsd: 60, slippageBps: 100 }, "32081020000000000000", "52933682999999999999", "575857476216119188"],
    [{ side: "sell", book: frac, shares: 7.123456, slippageBps: 0 }, "7123400000000000000", "3618687200000000000", "508000000000000000"],
  ];
  for (const [input, maker, taker, price] of cases) {
    const r = buildPredictFunMarketOrderAmounts(input);
    assert.equal(r.makerAmount, maker, `${input.side} maker`);
    assert.equal(r.takerAmount, taker, `${input.side} taker`);
    assert.equal(r.pricePerShareWei, price, `${input.side} price`);
  }
  assert.equal(buildPredictFunMarketOrderAmounts(cases[0][0]).isMinAmountOut, true, "buys send isMinAmountOut like the SDK");
  assert.equal(buildPredictFunMarketOrderAmounts(cases[1][0]).isMinAmountOut, false);
  assert.equal(buildPredictFunMarketOrderAmounts(cases[0][0]).slippageBps, "200");
});

test("market orders: an empty side, a buy under 1 USDT after rounding, and dust sells are plain errors", () => {
  const empty = { asks: [], bids: [] };
  assert.throws(() => buildPredictFunMarketOrderAmounts({ side: "buy", book: empty, valueUsd: 5 }), /No one is selling/);
  assert.throws(() => buildPredictFunMarketOrderAmounts({ side: "sell", book: empty, shares: 5 }), /No one is buying/);
  assert.throws(() => buildPredictFunMarketOrderAmounts({ side: "buy", book: thin, valueUsd: 0.5 }), /minimum buy is 1 USDT/);
  // the SDK signs 0.999999 USDT for $1 at 0.37, which the API rejects as under the minimum
  assert.throws(() => buildPredictFunMarketOrderAmounts({ side: "buy", book: thin, valueUsd: 1 }), /little over 1 USDT/);
  assert.throws(() => buildPredictFunMarketOrderAmounts({ side: "sell", book: thin, shares: 0.001 }), /0\.01 shares/);
  assert.doesNotThrow(() => buildPredictFunMarketOrderAmounts({ side: "sell", book: thin, shares: 0.5 }), "market sells go down to 0.01 share");
});

test("market orders: the No book is the Yes book flipped at complement prices, best level first", () => {
  const no = predictFunBookForOutcome({ asks: [[0.491, 10], [0.5, 5]], bids: [[0.49, 7], [0.48, 3]] }, 2, 3);
  assert.deepEqual(no.asks, [[0.51, 7], [0.52, 3]], "No asks = 1 − Yes bids");
  assert.deepEqual(no.bids, [[0.509, 10], [0.5, 5]], "No bids = 1 − Yes asks");
  const yes = predictFunBookForOutcome({ asks: [[0.5, 1], [0.4, 1]], bids: [[0.3, 1], [0.35, 1]] }, 1, 2);
  assert.deepEqual(yes.asks.map((l) => l[0]), [0.4, 0.5]);
  assert.deepEqual(yes.bids.map((l) => l[0]), [0.35, 0.3]);
  assert.equal(retainSignificantDigits(123456789n, 5), 123450000n);
  assert.equal(predictFunDecimalToWei(0.37), 370000000000000000n);
});

test("limit orders: cents on the market's step; 0.001-step prices keep their third decimal", () => {
  assert.equal(predictFunLimitPrice01FromCents("47", 2), 0.47);
  assert.equal(predictFunLimitPrice01FromCents("47.5", 2), null, "a 0.01-step market can't take 47.5¢");
  assert.equal(predictFunLimitPrice01FromCents("47.5", 3), 0.475);
  assert.equal(predictFunLimitPrice01FromCents("0", 2), null);
  assert.equal(predictFunLimitPrice01FromCents("100", 2), null);
  const sell = buildPredictFunLimitOrderAmounts({ side: "sell", price01: 0.475, quantityShares: 10, decimalPrecision: 3 });
  // SDK getLimitOrderAmounts(SELL, 0.475, 10): maker 10 shares, taker 4.75 USDT
  assert.equal(sell.pricePerShareWei, "475000000000000000");
  assert.equal(sell.makerAmount, "10000000000000000000");
  assert.equal(sell.takerAmount, "4750000000000000000");
  const buy = buildPredictFunLimitOrderAmounts({ side: "buy", price01: 0.475, usdAmount: 10, decimalPrecision: 3 });
  assert.equal(BigInt(buy.makerAmount) * 10n ** 18n, BigInt(buy.takerAmount) * BigInt(buy.pricePerShareWei), "amounts match the price exactly");
  assert.equal(BigInt(buy.makerAmount) % 10n ** 10n, 0n, "price-setting amount is a multiple of 1e10");
});

test("orders: EIP-712 hash equals the docs' test vector (dev.predict.fun/resources/order-signing)", () => {
  const order = buildPredictFunLimitOrder({
    maker: "0x1111111111111111111111111111111111111111",
    tokenId: "1000000000000000000",
    side: 0,
    makerAmount: "4000000000000000000",
    takerAmount: "10000000000000000000",
    feeRateBps: 200,
    salt: "123456789",
  });
  assert.equal(order.expiration, "4102444800");
  const typed = buildPredictFunTypedData({ chainId: 56, verifyingContract: "0x8BC070BEdAB741406F4B1Eb65A72bee27894B689", order });
  assert.equal(
    utils._TypedDataEncoder.hashDomain(typed.domain),
    "0x61e5a410200861954c73b7ec87a9054507b7b09d95035434808a719bf33bac8b"
  );
  assert.equal(hashPredictFunTypedData(typed), "0xe6a0edf257e9904e5fd4a1b8fdc3dd092e8789c4fa596ff6275097515ee4fd34");
});

test("Predict account calls: Kernel execute takes a 20-byte target (the SDK's layout), not a 32-byte padded one", () => {
  const target = "0x22DA1810B194ca018378464a58f6Ac2B10C9d244";
  const inner = "0xa22cb465" + "00".repeat(64);
  const data = encodePredictFunKernelExecution(target, inner);
  // SDK OrderBuilder.encodeExecutionCalldata(target, inner, 0n), run with ethers v6
  assert.equal(data.toLowerCase(), "0x22da1810b194ca018378464a58f6ac2b10c9d244" + "00".repeat(32) + inner.slice(2));
  assert.equal(utils.hexDataSlice(data, 0, 20).toLowerCase(), target.toLowerCase());
});

test("a stored 'account' equal to the wallet is a plain wallet: no Kernel call (that redeem was a silent no-op)", () => {
  const eoa = "0x1111111111111111111111111111111111111111";
  assert.equal(predictFunSmartAccountOrNull(eoa, eoa.toUpperCase().replace("0X", "0x")), null);
  assert.equal(predictFunSmartAccountOrNull(eoa, null), null);
  assert.equal(
    predictFunSmartAccountOrNull(eoa, "0x2222222222222222222222222222222222222222"),
    "0x2222222222222222222222222222222222222222"
  );
});

const openOrdersBody = {
  success: true,
  data: [
    {
      id: "101",
      marketId: 42,
      status: "OPEN",
      amount: "10000000000000000000",
      amountFilled: "2500000000000000000",
      isNegRisk: true,
      isYieldBearing: false,
      strategy: "LIMIT",
      order: { hash: "0xabc", maker: "0xAaAa000000000000000000000000000000000001", signer: "0xAaAa000000000000000000000000000000000001", tokenId: "777", makerAmount: "4000000000000000000", takerAmount: "10000000000000000000", side: 0 },
    },
    {
      id: "102",
      marketId: 43,
      status: "OPEN",
      order: { hash: "0xdef", maker: "0xAaAa000000000000000000000000000000000001", tokenId: "888", makerAmount: "5000000000000000000", takerAmount: "3000000000000000000", side: 1 },
    },
    { id: "103", marketId: 42, status: "FILLED", order: { maker: "0xAaAa000000000000000000000000000000000001", side: 0 } },
    { id: "104", marketId: 42, status: "OPEN", order: { maker: "0x9999999999999999999999999999999999999999", side: 0 } },
  ],
};

test("open orders: OPEN rows of this wallet, with side, price, size and fill", () => {
  const all = parsePredictFunOpenOrders(openOrdersBody, { owner: "0xaaaa000000000000000000000000000000000001" });
  assert.deepEqual(all.map((o) => o.id), ["101", "102"]);
  const [buy, sell] = all;
  assert.equal(buy.side, "buy");
  assert.equal(buy.price01, 0.4);
  assert.equal(buy.shares, 10);
  assert.equal(buy.filledShares, 2.5);
  assert.equal(buy.isNegRisk, true);
  assert.equal(sell.side, "sell");
  assert.equal(sell.price01, 0.6, "a sell's price is USDT received / shares given");
  assert.equal(sell.shares, 5);
  assert.deepEqual(parsePredictFunOpenOrders(openOrdersBody, { marketId: 43 }).map((o) => o.id), ["102"]);
  assert.equal(predictFunOrderOutcomeName("777", { outcomes: [{ onChainId: "777", name: "Yes" }] }), "Yes");
});

test("cancel: the remove body, and what each response list means", () => {
  assert.deepEqual(predictFunRemoveOrdersBody(["101", " 101 ", "102"]), { data: { ids: ["101", "102"] } });
  assert.throws(() => predictFunRemoveOrdersBody([]), /No order/);
  assert.throws(() => predictFunRemoveOrdersBody(Array.from({ length: 101 }, (_, i) => String(i))), /at most 100/);
  const ok = readPredictFunRemoveResult({ success: true, removed: ["101"], noop: [], rejected: [] }, ["101"]);
  assert.equal(ok.done, true);
  assert.equal(ok.message, null);
  const gone = readPredictFunRemoveResult({ success: true, removed: [], noop: ["101"], rejected: [] }, ["101"]);
  assert.equal(gone.done, true);
  assert.match(gone.message, /already filled or was cancelled/);
  const locked = readPredictFunRemoveResult({ success: true, removed: [], noop: [], rejected: ["101"] }, ["101"]);
  assert.equal(locked.done, false);
  assert.match(locked.message, /few seconds/);
  assert.equal(readPredictFunRemoveResult({ data: { removed: ["7"] } }, ["7"]).done, true, "also read under data");
});

test("after sending: the order's state is read until final", async () => {
  assert.deepEqual(readPredictFunOrderState({ data: { status: "FILLED", amount: "10", amountFilled: "4" } }), {
    status: "FILLED",
    filledFraction: 0.4,
  });
  const seen = [{ status: "OPEN", filledFraction: 0 }, { status: "FILLED", filledFraction: 1 }, { status: "OPEN", filledFraction: 0 }];
  let reads = 0;
  const final = await pollPredictFunOrderState(async () => seen[reads++], { tries: 5, sleep: async () => {} });
  assert.equal(final.status, "FILLED");
  assert.equal(reads, 2, "stops at the first final state");
  const open = await pollPredictFunOrderState(async () => ({ status: "OPEN", filledFraction: 0 }), { tries: 2, sleep: async () => {} });
  assert.equal(open.status, "OPEN");
});

test("transactions: a slow one is 'still confirming' (not a hang), and the next click doesn't send a duplicate", async () => {
  const never = { hash: "0xslow", wait: () => new Promise(() => {}) };
  await assert.rejects(waitForPredictFunTx(never, { what: "approval", timeoutMs: 20, pendingKey: "k1" }), (e) => {
    assert.ok(e instanceof PredictFunTxPendingError);
    assert.match(e.message, /still confirming on BNB Chain\. Check again in a minute/);
    return true;
  });
  assert.equal(readPendingPredictFunTx("k1"), "0xslow");
  // next click: no receipt yet → stop before sending another approval
  await assert.rejects(assertNoPendingPredictFunTx("k1", "approval", async () => null), PredictFunTxPendingError);
  // confirmed meanwhile → forget it and carry on
  await assertNoPendingPredictFunTx("k1", "approval", async () => ({ status: 1 }));
  assert.equal(readPendingPredictFunTx("k1"), null);

  const good = { hash: "0xok", wait: async () => ({ status: 1, transactionHash: "0xok" }) };
  assert.equal(await waitForPredictFunTx(good, { what: "redeem", pendingKey: "k2" }), "0xok");
  assert.equal(readPendingPredictFunTx("k2"), null);
  const reverted = { hash: "0xbad", wait: async () => ({ status: 0 }) };
  await assert.rejects(waitForPredictFunTx(reverted, { what: "redeem" }), /redeem failed on BNB Chain/);
  rememberPendingPredictFunTx("old", "0x1", Date.now() - 16 * 60_000);
  assert.equal(readPendingPredictFunTx("old"), null, "forgotten after 15 minutes");
});

test("errors read as what to do next", () => {
  assert.match(friendlyPredictFunError({ code: 4001, message: "User rejected the request." }), /cancelled the request in your wallet/);
  assert.match(friendlyPredictFunError({ code: "ACTION_REJECTED" }), /cancelled/);
  assert.match(friendlyPredictFunError(new Error("insufficient funds for intrinsic transaction cost")), /little BNB/);
  assert.match(predictFunApiErrorText("create_order_insufficient_collateral_balance"), /Not enough USDT/);
  assert.match(predictFunApiErrorText("", "This operation is not available in your jurisdiction", 403), /region/);
  const body = JSON.stringify({ success: false, code: 400, error: "create_order_min_order_value_not_met", message: "x" });
  assert.match(parsePredictFunApiErrorText(body, "fallback", 400), /minimum buy is 1 USDT/);
  assert.match(parsePredictFunApiErrorText(JSON.stringify({ code: 401, error: "unauthorized" }), "f", 401), /sign-in expired/);
  assert.equal(parsePredictFunApiErrorText(JSON.stringify({ error: "something_new", message: "Readable text" }), "f"), "Readable text");
});

function jwtWithExp(expSec) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp: expSec })}.sig`;
}

test("sign-in: a saved token is used until its exp (24 h without one), minus a 5-minute margin", () => {
  const now = Date.UTC(2026, 11, 8, 12);
  assert.equal(predictFunJwtExpiresAtMs(jwtWithExp(now / 1000 + 3600)), now + 3600_000);
  assert.equal(isPredictFunJwtUsable(jwtWithExp(now / 1000 + 3600), null, now), true);
  assert.equal(isPredictFunJwtUsable(jwtWithExp(now / 1000 + 120), null, now), false, "inside the margin");
  assert.equal(isPredictFunJwtUsable(jwtWithExp(now / 1000 - 1), null, now), false);
  assert.equal(isPredictFunJwtUsable("opaque-token-123", now - 25 * 3600_000, now), false, "older than 24 h");
  assert.equal(isPredictFunJwtUsable("opaque-token-123", now - 3600_000, now), true);
});

test("redeem: the call the SDK makes for standard and negative-risk markets", () => {
  const conditionId = "0x" + "ab".repeat(32);
  const std = buildPredictFunRedeemCall(56, { conditionId, indexSet: 2, amountWei: 0n, isNegRisk: false, isYieldBearing: false });
  assert.equal(std.target, "0x22DA1810B194ca018378464a58f6Ac2B10C9d244", "ConditionalTokens");
  const stdArgs = new utils.Interface([
    "function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets)",
  ]).decodeFunctionData("redeemPositions", std.data);
  assert.equal(stdArgs.collateralToken, "0x55d398326f99059fF775485246999027B3197955");
  assert.deepEqual(stdArgs.indexSets.map(String), ["2"]);
  const neg = buildPredictFunRedeemCall(56, { conditionId, indexSet: 1, amountWei: 5n * 10n ** 18n, isNegRisk: true, isYieldBearing: true });
  assert.equal(neg.target, "0x41dCe1A4B8FB5e6327701750aF6231B7CD0B2A40", "YieldBearingNegRiskAdapter");
  const negArgs = new utils.Interface(["function redeemPositions(bytes32 conditionId, uint256[] amounts)"]).decodeFunctionData(
    "redeemPositions",
    neg.data
  );
  assert.deepEqual(negArgs.amounts.map(String), ["5000000000000000000", "0"]);
});

test("redeem: a resolved market's WON outcome is redeemable even with no prices left", () => {
  const market = {
    id: 9,
    status: "RESOLVED",
    conditionId: "0x" + "cd".repeat(32),
    isNegRisk: false,
    outcomes: [{ indexSet: 1, name: "Yes", status: "WON" }, { indexSet: 2, name: "No", status: "LOST" }],
  };
  assert.equal(readPredictFunWinningIndexSet(market), 1);
  assert.equal(readPredictFunWinningIndexSet({ ...market, outcomes: [], resolution: { indexSet: 2 } }), 2);
  const won = { amount: "3000000000000000000", market, outcome: { indexSet: 1, name: "Yes", status: "WON" } };
  assert.equal(predictFunPositionRedeemEligible(won), true);
  const lost = { amount: "3000000000000000000", market, outcome: { indexSet: 2, name: "No", status: "LOST" } };
  assert.equal(predictFunPositionRedeemEligible(lost), false);
  const open = { amount: "3000000000000000000", market: { ...market, status: "REGISTERED" }, outcome: { indexSet: 1, status: "WON" } };
  assert.equal(predictFunPositionRedeemEligible(open), false, "not before the market is resolved on-chain");
});
