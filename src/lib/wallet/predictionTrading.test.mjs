// Run with: npm test
// Prediction-market trading fixes (2026-12-05): the wallet's provider really moves chain before a trade, Predict.fun
// prices orders off the book (No = complement of the Yes book) with its documented minimums, Myriad prices in cents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { providers } from "ethers";

const { moveToChain } = await import("./evmChain.ts");
const { resolvePredictFunTradePrice01 } = await import("../predictfun/predictFunOutcomePrices.ts");
const { buildPredictFunLimitOrderAmounts, PREDICT_FUN_MIN_ORDER_USD } = await import("../predictfun/predictFunLimitOrderAmounts.ts");
const { myriadLimitPriceWeiFromCents } = await import("../myriad/orderBookEip712.ts");

/** Privy 3.52's embedded wallet: `switchChain` only changes React state; the provider keeps its chain unless it gets
 *  `wallet_switchEthereumChain` itself (then it moves and emits chainChanged). */
function privyLike(startChain) {
  const listeners = {};
  const provider = {
    chainId: startChain,
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return "0x" + provider.chainId.toString(16);
      if (method === "net_version") return String(provider.chainId);
      if (method === "wallet_switchEthereumChain") {
        provider.chainId = Number(params[0].chainId);
        (listeners.chainChanged ?? []).forEach((f) => f(params[0].chainId));
        return null;
      }
      throw new Error("unexpected " + method);
    },
    on: (e, f) => ((listeners[e] ??= []).push(f)),
    removeListener: () => {},
  };
  const wallet = { chainId: `eip155:${startChain}`, switchChain: async (id) => { wallet.chainId = `eip155:${id}`; } };
  return { provider, wallet };
}

test("moveToChain: the provider the signer already uses ends up on the new chain", async () => {
  const { provider, wallet } = privyLike(137);
  const signer = new providers.Web3Provider(provider, "any").getSigner();
  assert.equal((await signer.provider.getNetwork()).chainId, 137);
  // what the old code did: switch the wallet only. The provider stays on Polygon (the first-click failure)
  await wallet.switchChain(56);
  assert.equal(provider.chainId, 137);
  const r = await moveToChain(56, { wallet, signer, chainName: "BNB Smart Chain" });
  assert.equal(r.ok, true);
  assert.equal(provider.chainId, 56);
  assert.equal((await signer.provider.getNetwork()).chainId, 56);
  assert.equal(r.provider, provider, "trades send through this same provider");
});

test("moveToChain: a bare provider (the Limitless withdrawal) moves too", async () => {
  const { provider, wallet } = privyLike(137);
  const r = await moveToChain(8453, { wallet, provider, chainName: "Base" });
  assert.equal(r.ok, true);
  assert.equal(provider.chainId, 8453);
  assert.equal(wallet.chainId, "eip155:8453");
});

test("moveToChain: a refused switch is an error to show, not a hang", async () => {
  const { provider, wallet } = privyLike(137);
  provider.request = async ({ method }) => {
    if (method === "wallet_switchEthereumChain") throw new Error("User rejected the request");
    return "0x89";
  };
  const r = await moveToChain(56, { wallet, provider, chainName: "BNB Smart Chain", timeoutMs: 300 });
  assert.equal(r.ok, false);
  assert.match(r.error, /BNB Smart Chain/);
});

const book = { bids: [[0.33, 100], [0.32, 50]], asks: [[0.37, 80], [0.38, 10]] };
test("Predict.fun: Yes buys at the best ask, Yes sells at the best bid (not the 0.35 mid)", () => {
  const market = { outcomes: [{ indexSet: 1, name: "Yes" }, { indexSet: 2, name: "No" }], decimalPrecision: 2 };
  assert.equal(resolvePredictFunTradePrice01({ marketRaw: market, outcomeIndex: 1, side: "buy", orderbook: book }), 0.37);
  assert.equal(resolvePredictFunTradePrice01({ marketRaw: market, outcomeIndex: 1, side: "sell", orderbook: book }), 0.33);
});

test("Predict.fun: No trades at the complement of the Yes book, exactly", () => {
  const market = { outcomes: [{ indexSet: 1, name: "Yes" }, { indexSet: 2, name: "No" }], decimalPrecision: 2 };
  // buy No = 1 − best Yes bid; sell No = 1 − best Yes ask (dev.predict.fun/concepts/order-book)
  assert.equal(resolvePredictFunTradePrice01({ marketRaw: market, outcomeIndex: 2, side: "buy", orderbook: book }), 0.67);
  assert.equal(resolvePredictFunTradePrice01({ marketRaw: market, outcomeIndex: 2, side: "sell", orderbook: book }), 0.63);
});

test("Predict.fun: minimums are 1 USDT to buy and 1 share to sell, and $1 at 0.37 is not rounded under $1", () => {
  assert.equal(PREDICT_FUN_MIN_ORDER_USD, 1);
  const buy = buildPredictFunLimitOrderAmounts({ side: "buy", price01: 0.37, usdAmount: 1 });
  assert.ok(Number(buy.makerAmount) >= 1e18, `maker ${buy.makerAmount} is at least 1 USDT`);
  assert.throws(() => buildPredictFunLimitOrderAmounts({ side: "buy", price01: 0.37, usdAmount: 0.95 }), /at least 1/);
  assert.throws(() => buildPredictFunLimitOrderAmounts({ side: "sell", price01: 0.37, quantityShares: 0.5 }), /1 share/);
  assert.doesNotThrow(() => buildPredictFunLimitOrderAmounts({ side: "sell", price01: 0.37, quantityShares: 1 }));
});

test("Myriad: limit prices are whole cents (a multiple of the 1e16 tick)", () => {
  // the widget: 2% past the best price, buy rounded up, sell rounded down
  const buyCents = Math.min(99, Math.max(1, Math.ceil(0.35 * 102 - 1e-9)));
  const sellCents = Math.max(1, Math.min(99, Math.floor(0.35 * 98 + 1e-9)));
  assert.equal(buyCents, 36);
  assert.equal(sellCents, 34);
  for (const c of [buyCents, sellCents, 1, 99]) {
    const wei = BigInt(myriadLimitPriceWeiFromCents(c));
    assert.equal(wei % 10n ** 16n, 0n);
    assert.equal(wei, BigInt(c) * 10n ** 16n);
  }
});
