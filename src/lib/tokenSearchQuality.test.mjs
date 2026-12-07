// Run with: npm test
// Token search keeps the real coins (owner, 2026-12-08: fake Bitcoins listed above cbBTC). Rows below are trimmed
// from live Base search results of 8 Dec.
import { test } from "node:test";
import assert from "node:assert/strict";

const { realSearchTokens, searchOrder, majorForQuery } = await import("./tokenSearchQuality.ts");

const row = (symbol, name, tokenAddress, usdPrice, liquidityUsd, vol) => ({
  symbol,
  name,
  tokenAddress,
  usdPrice,
  liquidityUsd,
  totalVolume: { "24h": vol },
});
const CBBTC = "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf";
const syms = (rows) => rows.map((r) => `${r.symbol}:${r.tokenAddress.slice(0, 6)}`);

const btc = [
  row("BTC", "Bitcoin Base", "0xFaF1C31F6855E91B1a905761C81A79e4966e4709", 0.00086, 7011, 35),
  row("CBBTC", "Coinbase Wrapped BTC", CBBTC, 47810, 77406795, 474877319),
  row("LBTC", "Lombard BTC", "0xecAc9C5F704e954931349Da37F60E39f515c11c1", 47925, 2554987, 127701),
  row("BTCUSD", "Bitcoin USD", "0xe4b20925D9E9a62F1E492e15a81dC0de62804dd4", 0.9975, 251, 516),
  row("BTCB", "Bitcoin on Base", "0x0c41F1FC9022FEB69aF6dc666aBfE73C9FFDA7ce", 0.0283, 138739, 8213),
  row("WBTC", "Wrapped BTC Tron TRC20", "0x22a8371DB6Fc8596fcc95a446b535770bF87fe7B", 0.0003, 33, 17),
  row("BTCV", "Bitcoin On Virtuals", "0x89C202e98F41CDEB7b397E35a0882315D2fFC8De", 0.00017, 31213, 161),
  row("BTC🚀", "EasyVest🌍", "0x5679A576c13116e81F0EC66889779eb1699e98f1", 24075, 40, 16),
  row("UBR", "UNITED RESERVE BTC", "0x34583Dda362eE95960460D5436580963edc00943", 9e-15, 0, 4209),
];

test('"btc": the fake Bitcoins go and cbBTC comes first', () => {
  const out = searchOrder(realSearchTokens(btc), "btc");
  assert.deepEqual(syms(out), ["CBBTC:0xcbB7", "LBTC:0xecAc", "BTCV:0x89C2"]);
});

test('"bitcoin": a real WBTC stays (it trades at the Bitcoin price), copies and dust go', () => {
  const rows = [
    row("WBTC", "Wrapped Bitcoin", "0x0555E30da8f98308EdB960aa94C0Db47230d2B9c", 47800, 4695382, 253367),
    row("QBTC", "Quantum Resistant Bitcoin", "0x76318013aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 2.79e-7, 121695, 292871),
    row("ABR", "American Bitcoin Reserve", "0x65d88661aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0000022, 0, 1070423),
    row("UBF", "United Bitcoin Fund", "0x036575e0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 1.8e-8, 3, 120453),
    row("BTC", "Bitcoin", "0x1111111111111111111111111111111111111111", 0.5, 300000, 9000),
  ];
  // cbBTC added by the search when "bitcoin" missed it: its price checks the others
  const withMain = [row("CBBTC", "Coinbase Wrapped BTC", CBBTC, 47810, 77406795, 474877319), ...rows];
  const out = searchOrder(realSearchTokens(withMain), "bitcoin");
  assert.deepEqual(syms(out), ["CBBTC:0xcbB7", "WBTC:0x0555", "QBTC:0x7631"]);
  // without the main token: a token calling itself Bitcoin needs real money behind it
  assert.deepEqual(syms(realSearchTokens(rows)), ["WBTC:0x0555", "QBTC:0x7631", "BTC:0x1111"]);
  assert.deepEqual(syms(realSearchTokens(rows, { btc: 47810 })), ["WBTC:0x0555", "QBTC:0x7631"]);
});

test("every coin: copies of a ticker go, two real tokens with one ticker both stay", () => {
  const aero = [
    row("AERO", "Aero", "0x3f5bF3EdAc59d650D8fDf9657a71F2f904A3a4Ee", 0.31, 20286532, 10918866),
    row("AERO", "Aerodrome Finance", "0x940181a94A35A4569E4529A3CDfB74e38FD98631", 0.32, 5691819, 1211280),
    row("AERO", "Aero", "0xb200000000000000000000000000000000000000", 0.0000715, 0, 36105),
    row("AERO", "Aero", "0x85b587A3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0000267, 0, 15231),
    row("AERO", "Aero", "0x247696afaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0000266, 50000, 15824),
  ];
  assert.deepEqual(syms(searchOrder(realSearchTokens(aero), "aero")), ["AERO:0x3f5b", "AERO:0x9401"]);
  const brett = [
    row("BRETT", "Brett", "0x532f27101965dd16442E59d40670FaF5eBB142E4", 0.00291, 1361416, 44195),
    row("BRETT", "BRETT", "0xF696E07Eaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0, 0, 0),
    row("CHRETT", "Chinese BRETT", "0xF8a99F2baaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0000211, 15894, 0),
    row("BEOW", "Brett Meow", "0x281e7511aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0000035, 10, 0),
  ];
  assert.deepEqual(syms(searchOrder(realSearchTokens(brett), "brett")), ["BRETT:0x532f", "CHRETT:0xF8a9"]);
});

test("dollar coins: USDC first, its copies go, real bridged USDC stays", () => {
  const rows = [
    row("USDC", "USDC", "0x584fBCa5aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 4.75e-8, 1, 0),
    row("USDBC", "Bridged USDC (Base)", "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", 1.0, 884501, 349839),
    row("USDC", "USDC", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 1.0, 238955201, 619298022),
    row("USDBC", "Bridge USDC", "0x2E078FA1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 6e-10, 5000, 0),
    row("MUSDC", "Moonwell USDC", "0xEdc817A2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0.0246, 6038, 0),
  ];
  assert.deepEqual(syms(searchOrder(realSearchTokens(rows), "usdc")), ["USDC:0x8335", "USDBC:0xd9aA", "MUSDC:0xEdc8"]);
});

test("the main token always stays, and only some searches mean a big coin", () => {
  assert.equal(majorForQuery("$BTC")?.id, "btc");
  assert.equal(majorForQuery("Bitcoin")?.id, "btc");
  assert.equal(majorForQuery("ethereum")?.id, "eth");
  assert.equal(majorForQuery("usdt")?.id, "usdt");
  assert.equal(majorForQuery("btcb"), null);
  assert.equal(majorForQuery("aero"), null);
  const thin = [row("CBBTC", "Coinbase Wrapped BTC", CBBTC, 47810, null, 0)];
  assert.equal(realSearchTokens(thin).length, 1);
});
