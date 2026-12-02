// The 0x client must never pass on a response that could send funds anywhere
// but a registered 0x Settler via the pinned AllowanceHolder, pay someone
// other than the user, or weaken the user's slippage.
// fetch and the Settler registry are stubbed: no network.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/zeroex.test.mjs
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, parseAbi } from "viem";

process.env.ZEROX_API_KEY = "test-key";
const { zeroExQuote, zeroExPrice } = await import("./zeroex.ts");
const { ApiError } = await import("../http/apiError.ts");

const HOLDER = "0x0000000000001ff3684f28c67538d4d072c22734";
const SETTLER = "0x103502909141F7025a94b7b99A276dCD128e21a8";
const EVIL = "0x1111111111111111111111111111111111111111";
const ETH = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const TOKEN = "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf";
const TAKER = "0x27b172cb6fd4f1c2a1d0e9b5c3a4f8e2d1c0fe41";
const ZERO = "0x0000000000000000000000000000000000000000";
const settlers = { settlers: async () => new Set([SETTLER.toLowerCase()]) };

const holderAbi = parseAbi(["function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)"]);
const settlerAbi = parseAbi(["function execute((address recipient, address buyToken, uint256 minAmountOut) slippage, bytes[] actions, bytes32 zid) payable returns (bool)"]);
function calldata({ operator = SETTLER, token = ZERO, amount = BigInt(1000), target = SETTLER, recipient = TAKER, buyToken = TOKEN, minAmountOut = BigInt(4950) } = {}) {
  const inner = encodeFunctionData({ abi: settlerAbi, functionName: "execute", args: [{ recipient, buyToken, minAmountOut }, ["0x1234"], "0x" + "00".repeat(32)] });
  return encodeFunctionData({ abi: holderAbi, functionName: "exec", args: [operator, token, amount, target, inner] });
}

const req = {
  sellToken: ETH,
  buyToken: TOKEN,
  sellAmount: BigInt(1000),
  taker: TAKER,
  slippageBps: 100,
  fee: { bps: 100, recipient: "0x000000000000000000000000000000000000dEaD" },
  feeToken: ETH,
};
const good = (data = calldata()) => ({
  liquidityAvailable: true,
  sellToken: ETH.toLowerCase(),
  buyToken: TOKEN.toLowerCase(),
  sellAmount: "1000",
  buyAmount: "5000",
  minBuyAmount: "4950",
  allowanceTarget: HOLDER,
  fees: { integratorFee: { amount: "10", token: ETH.toLowerCase() }, zeroExFee: { amount: "2", token: ETH.toLowerCase() } },
  issues: { allowance: null, balance: null },
  tokenMetadata: { buyToken: { buyTaxBps: "0", sellTaxBps: "0" }, sellToken: { sellTaxBps: "0" } },
  totalNetworkFee: "3000",
  transaction: { to: HOLDER, data, value: "1000", gas: "300000" },
});

const realFetch = globalThis.fetch;
let reply;
let lastUrl;
let lastHeaders;
beforeEach(() => {
  globalThis.fetch = async (url, init) => {
    lastUrl = String(url);
    lastHeaders = init?.headers;
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function rejects(body, code, status, r = req) {
  reply = { body, status };
  await assert.rejects(zeroExQuote(r, settlers), (e) => e instanceof ApiError && e.code === code);
}

test("a correct quote passes, with the key in a header and the fee taken in the pay token", async () => {
  reply = { body: good() };
  const r = await zeroExQuote(req, settlers);
  assert.equal(r.transaction.to.toLowerCase(), HOLDER);
  assert.equal(r.transaction.value, BigInt(1000));
  assert.equal(lastHeaders["0x-api-key"], "test-key");
  assert.ok(!lastUrl.includes("test-key"), "the API key must not be in the URL");
  assert.match(lastUrl, /swapFeeToken=0xEeee/i);
  assert.match(lastUrl, /chainId=8453/);
});

test("rejects a transaction to any other contract", async () => {
  const b = good();
  b.transaction.to = EVIL;
  await rejects(b, "UPSTREAM_UNAVAILABLE");
});

test("rejects a wrong ETH value", async () => {
  const b = good();
  b.transaction.value = "999999";
  await rejects(b, "UPSTREAM_UNAVAILABLE");
});

test("calldata: rejects an operator or target that isn't a registered 0x Settler", async () => {
  await rejects(good(calldata({ operator: EVIL, target: EVIL })), "UPSTREAM_UNAVAILABLE");
  await rejects(good(calldata({ operator: EVIL })), "UPSTREAM_UNAVAILABLE"); // operator != target
  await rejects(good(calldata({ target: EVIL, operator: EVIL })), "UPSTREAM_UNAVAILABLE");
});

test("calldata: rejects another token or amount being granted", async () => {
  await rejects(good(calldata({ token: TOKEN })), "UPSTREAM_UNAVAILABLE");
  await rejects(good(calldata({ amount: BigInt(10 ** 9) })), "UPSTREAM_UNAVAILABLE");
});

test("calldata: rejects paying someone else, another buy token, or a lower minimum", async () => {
  await rejects(good(calldata({ recipient: EVIL })), "UPSTREAM_UNAVAILABLE");
  await rejects(good(calldata({ buyToken: EVIL })), "UPSTREAM_UNAVAILABLE");
  await rejects(good(calldata({ minAmountOut: BigInt(1) })), "UPSTREAM_UNAVAILABLE");
});

test("calldata: rejects anything that isn't AllowanceHolder.exec -> Settler.execute", async () => {
  await rejects(good("0x2213bc0b" + "00".repeat(64)), "UPSTREAM_UNAVAILABLE");
  await rejects(good("0xdeadbeef"), "UPSTREAM_UNAVAILABLE");
});

test("fails closed when the Settler registry can't be read", async () => {
  reply = { body: good() };
  await assert.rejects(
    zeroExQuote(req, { settlers: async () => { throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "x"); } }),
    (e) => e instanceof ApiError && e.code === "UPSTREAM_UNAVAILABLE",
  );
});

test("rejects a minimum below the user's slippage", async () => {
  const b = good(calldata({ minAmountOut: BigInt(1) }));
  b.minBuyAmount = "1";
  await rejects(b, "UPSTREAM_UNAVAILABLE");
});

test("rejects other tokens or amounts than requested", async () => {
  await rejects({ ...good(), buyToken: EVIL }, "UPSTREAM_UNAVAILABLE");
  await rejects({ ...good(), sellAmount: "1001" }, "UPSTREAM_UNAVAILABLE");
});

test("rejects an approval spender other than AllowanceHolder", async () => {
  const sellReq = { ...req, sellToken: TOKEN, buyToken: ETH };
  const b = {
    ...good(calldata({ token: TOKEN, buyToken: ETH })),
    sellToken: TOKEN.toLowerCase(),
    buyToken: ETH.toLowerCase(),
    issues: { allowance: { actual: "0", spender: EVIL } },
  };
  b.transaction = { ...b.transaction, value: "0" };
  await rejects(b, "UPSTREAM_UNAVAILABLE", 200, sellReq);
});

test("rejects a fee in an unexpected token", async () => {
  const b = good();
  b.fees.integratorFee.token = TOKEN.toLowerCase();
  await rejects(b, "UPSTREAM_UNAVAILABLE");
});

test("no liquidity and bad input map to user-facing codes", async () => {
  await rejects({ liquidityAvailable: false }, "INSUFFICIENT_LIQUIDITY");
  await rejects({ name: "INPUT_INVALID" }, "INSUFFICIENT_LIQUIDITY", 400);
  await rejects({ name: "SELL_AMOUNT_TOO_SMALL" }, "AMOUNT_TOO_SMALL", 400);
  await rejects({ name: "UNAUTHORIZED" }, "UPSTREAM_UNAVAILABLE", 401);
});

test("an indicative price has no transaction", async () => {
  const b = good();
  delete b.transaction;
  reply = { body: b };
  const r = await zeroExPrice(req);
  assert.equal(r.transaction, null);
});

/* ------------------------------------------------------------------- route */

const { parseRoute } = await import("./zeroex.ts");
const { presentRoute } = await import("./swap.ts");
const WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const CBBTC = "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf";
const fill = (from, to, proportionBps, source = "Uniswap_V3") => ({ from: from.toLowerCase(), to: to.toLowerCase(), proportionBps: String(proportionBps), source });
const tok = (address, symbol) => ({ address: address.toLowerCase(), symbol });
const info = (address, symbol) => ({ address, symbol, name: symbol, decimals: 18, logoUrl: null });
const buyWithEth = { sellToken: info(ETH, "ETH"), buyToken: info(TOKEN, "VVV") };

test("route: ETH -> WETH -> USDC -> VVV, as the Exchange page shows it", () => {
  const r = parseRoute({ fills: [fill(WETH, USDC, 10000, "Manta"), fill(USDC, TOKEN, 10000, "Uniswap_V4")], tokens: [tok(WETH, "WETH"), tok(USDC, "USDC"), tok(TOKEN, "VVV")] });
  assert.deepEqual(presentRoute(buyWithEth, r).path, ["ETH", "WETH", "USDC", "VVV"]);
  assert.deepEqual(presentRoute(buyWithEth, r).sources, ["Manta", "Uniswap_V4"]);
});

test("route: the largest part of a split is shown, sources by size", () => {
  const r = parseRoute({
    fills: [fill(USDC, WETH, 8525, "Kipseli"), fill(USDC, CBBTC, 1475, "Kipseli"), fill(CBBTC, WETH, 1475, "Hanji"), fill(WETH, TOKEN, 4000, "Aero"), fill(WETH, TOKEN, 6000, "Uni")],
    tokens: [tok(USDC, "USDC"), tok(CBBTC, "cbBTC"), tok(WETH, "WETH"), tok(TOKEN, "VVV")],
  });
  const out = presentRoute({ sellToken: info(USDC, "USDC"), buyToken: info(TOKEN, "VVV") }, r);
  assert.deepEqual(out.path, ["USDC", "WETH", "VVV"]);
  assert.deepEqual(out.sources, ["Kipseli", "Uni", "Aero", "Hanji"]);
});

test("route: a sell for ETH ends in ETH", () => {
  const r = parseRoute({ fills: [fill(TOKEN, WETH, 10000)], tokens: [tok(TOKEN, "VVV"), tok(WETH, "WETH")] });
  assert.deepEqual(presentRoute({ sellToken: info(TOKEN, "VVV"), buyToken: info(ETH, "ETH") }, r).path, ["VVV", "WETH", "ETH"]);
});

test("route: missing, broken, circular or hostile data never breaks a price", () => {
  for (const bad of [undefined, null, 5, "x", {}, { fills: null }, { fills: [{}] }, { fills: [null, 1] }, { fills: [fill(WETH, WETH, 10000)] }, { fills: [fill(WETH, USDC, 5), fill(USDC, WETH, 5)] }]) {
    assert.equal(parseRoute(bad), null);
  }
  assert.equal(presentRoute(buyWithEth, null), null);
  // A route that doesn't reach the bought token isn't shown.
  assert.equal(presentRoute(buyWithEth, parseRoute({ fills: [fill(WETH, CBBTC, 10000)], tokens: [] })), null);
  // A hop token can't pose as a known one, and control characters are stripped.
  const r = parseRoute({ fills: [fill(WETH, EVIL, 10000), fill(EVIL, TOKEN, 10000)], tokens: [tok(EVIL, "VVV")] });
  assert.deepEqual(presentRoute(buyWithEth, r).path, ["ETH", "WETH", "0x1111…1111", "VVV"]);
  for (const fake of ["USDC", "usdc", "WETH", "ETH"]) {
    const p = parseRoute({ fills: [fill(WETH, EVIL, 10000), fill(EVIL, TOKEN, 10000)], tokens: [tok(EVIL, fake)] });
    assert.equal(presentRoute(buyWithEth, p).path[2], "0x1111…1111", fake);
  }
  const t = parseRoute({ fills: [fill(WETH, EVIL, 10000), fill(EVIL, TOKEN, 10000)], tokens: [tok(EVIL, "A‮B" + "x".repeat(99))] });
  const hop = presentRoute(buyWithEth, t).path[2];
  assert.ok(hop.length <= 16 && !hop.includes("‮"));
});
