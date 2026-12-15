// Run with: npm test
// Fixtures: real Relay answers (POST https://api.relay.link/quote, 2026-12-14) for a public address,
// trimmed to the fields that are read. USDT10: 10 USDT on Arbitrum (approval to the depository);
// ETH: 0.005 ETH on Arbitrum (no approval); ARB: 100 ARB on Arbitrum (swap route via the approval proxy).
import { test } from "node:test";
import assert from "node:assert/strict";

const { planFromRelayQuote, relayErrorKind, relayStatusOf } = await import("./relayQuote.ts");
const { assertConvertQuote } = await import("../contracts/anyDeposit.ts");

const USDT10 = {"requestId":"0x1797257671741ad136b2cb23f3da201fdbc0f23471926b75d2f35d03c3776cd8","steps":[{"id":"approve","kind":"transaction","items":[{"status":"incomplete","data":{"from":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","to":"0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9","data":"0x095ea7b30000000000000000000000004cd00e387622c35bddb9b4c962c136462338bc310000000000000000000000000000000000000000000000000000000000989680","value":"0","chainId":42161}}]},{"id":"deposit","kind":"transaction","items":[{"status":"incomplete","data":{"from":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","to":"0x4cd00e387622c35bddb9b4c962c136462338bc31","data":"0xe8017952000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045000000000000000000000000fd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb900000000000000000000000000000000000000000000000000000000009896808fda73e2a22138cd6af81ac5bffef23a4509d54df88ef28d494d6307179195f1","value":"0","chainId":42161}}]}],"fees":{"app":{"amountUsd":"2.008641"}},"details":{"operation":"swap","sender":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","recipient":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","currencyIn":{"currency":{"chainId":42161,"address":"0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9","symbol":"USDT","decimals":6},"amount":"10000000","amountUsd":"9.993240"},"currencyOut":{"currency":{"chainId":8453,"address":"0x0000000000000000000000000000000000000000","symbol":"ETH","decimals":18},"amount":"5456844270751781","amountUsd":"7.929739"}}};
const ETH = {"requestId":"0x17972576403a56e0ce84de075966357fdd2e3b965ec1a038642462a3bc9c43f3","steps":[{"id":"deposit","kind":"transaction","items":[{"status":"incomplete","data":{"from":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","to":"0x4cd00e387622c35bddb9b4c962c136462338bc31","data":"0x49290c1c000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa9604573914f0ebd7f31015573284db0a956ad9c943f4515b935eb3196a1285d4b17f2","value":"5000000000000000","chainId":42161}}]}],"fees":{"app":{"amountUsd":"1.460439"}},"details":{"operation":"swap","sender":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","recipient":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","currencyIn":{"currency":{"chainId":42161,"address":"0x0000000000000000000000000000000000000000","symbol":"ETH","decimals":18},"amount":"5000000000000000","amountUsd":"7.265865"},"currencyOut":{"currency":{"chainId":8453,"address":"0x0000000000000000000000000000000000000000","symbol":"ETH","decimals":18},"amount":"3977090365190724","amountUsd":"5.779400"}}};
const ARB = {"requestId":"0x17972576377b4b2d9115a8ac5746ffd80de1012be12bfb6f0b0589162c233736","steps":[{"id":"approve","kind":"transaction","items":[{"status":"incomplete","data":{"from":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","to":"0x912ce59144191c1204e64559fe8253a0e49e6548","data":"0x095ea7b30000000000000000000000005567954cd026cebfe486062cb75848e0f1c12e580000000000000000000000000000000000000000000000056bc75e2d63100000","value":"0","chainId":42161}}]},{"id":"deposit","kind":"transaction","items":[{"status":"incomplete","data":{"from":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","to":"0x5567954cd026cebfe486062cb75848e0f1c12e58","data":"0xf9e4bab400000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000140000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef00000000000000000000000000000000000000000000000000000000000005e00000000000000000000000000000000000000000000000000000000000000001000000000000000000000000912ce59144191c1204e64559fe8253a0e49e654800000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000056bc75e2d6310000000000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000016000000000000000000000000000000000000000000000000000000000000002e0000000000000000000000000912ce59144191c1204e64559fe8253a0e49e65480000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000044095ea7b300000000000000000000000057f96440f1b1cad53b40a8924bd540b1279a491c0000000000000000000000000000000000000000000000056bc75e2d631000000000000000000000000000000000000000000000000000000000000000000000000000000000000057f96440f1b1cad53b40a8924bd540b1279a491c00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000d93f0bde2552ffe6eeda550918638529c6cf2ea14f9ea0572d6f8800000000000000056bc75e2d63100000000000000000000000186f0cf93b78c407e6eeda550918638529c6cf2ea14f9ea0572d6f880729e2a4716d9f7dd17858d5d504426d228697f7912ce59144191c1204e64559fe8253a0e49e6548eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeea6c5c7d189fa4eb5af8ba34e63dcdd3a635d433f82af49447d8a07e3bd95bd0d56f35241523fbab12bfd1fc5e25a8f55c2e849492ad7966ea8a0dd9e7102040802f91d8eeb47db050669059201ff000000000000000000000000000000000000000729e2a4716d9f7dd17858d5d504426d228697f700000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000e45d1fe6a200000000000000000000000000000000000000000000000000000000000000000000000000000000000000004cd00e387622c35bddb9b4c962c136462338bc310000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000004449290c1c000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045402ef67f1d450d0738a1b049598903858ee43f64cf97ab0053de2ab8f48ddd7900000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000021637332c2619850b0f6bfb21eb2101ed08dff6475ca8a5119d2b4b773675279710000000000000000000000000000000000000000000000000000000000000000402ef67f1d450d0738a1b049598903858ee43f64cf97ab0053de2ab8f48ddd79","value":"0","chainId":42161}}]}],"fees":{"app":{"amountUsd":"0.305945"}},"details":{"operation":"swap","sender":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","recipient":"0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045","currencyIn":{"currency":{"chainId":42161,"address":"0x912ce59144191c1204e64559fe8253a0e49e6548","symbol":"ARB","decimals":18},"amount":"100000000000000000000","amountUsd":"10.207812"},"currencyOut":{"currency":{"chainId":8453,"address":"0x0000000000000000000000000000000000000000","symbol":"ETH","decimals":18},"amount":"6772673052823445","amountUsd":"9.841866"}}};

const WALLET = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const USDT_ARB = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
const ARB_ARB = "0x912CE59144191C1204E64559FE8253a0e49E6548";
const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
const APPROVAL_PROXY = "0x5567954cd026cebfe486062cb75848e0f1c12e58";
const clone = (o) => JSON.parse(JSON.stringify(o));
const want = (token, amount) => ({ wallet: WALLET, chainId: 42161, token, amount });

test("a coin: exact approval to Relay's depository, then the deposit", () => {
  const p = planFromRelayQuote(USDT10, want(USDT_ARB, "10000000"));
  assert.equal(p.requestId, USDT10.requestId);
  assert.deepEqual(p.approval, { token: USDT_ARB.toLowerCase(), spender: DEPOSITORY, amount: "10000000" });
  assert.equal(p.deposit.to, DEPOSITORY);
  assert.equal(p.deposit.value, "0");
  assert.equal(p.deposit.chainId, 42161);
  assert.ok(p.usdIn > 9 && p.usdIn < 11);
  assert.ok(p.appFeeUsd > 1.9 && p.appFeeUsd < 2.1, "the $2 + 0.1% app fee Relay priced");
  assert.ok(BigInt(p.ethOut) > 0n);
});

test("the network's own coin: no approval, the amount as value", () => {
  const p = planFromRelayQuote(ETH, want(null, "5000000000000000"));
  assert.equal(p.approval, null);
  assert.equal(p.deposit.value, "5000000000000000");
  assert.equal(p.deposit.to, DEPOSITORY);
});

test("a coin Relay swaps first goes through its approval proxy", () => {
  const p = planFromRelayQuote(ARB, want(ARB_ARB, "100000000000000000000"));
  assert.equal(p.approval.spender, APPROVAL_PROXY);
  assert.equal(p.deposit.to, APPROVAL_PROXY);
});

test("the v3 shape (step data without items) reads the same", () => {
  const v3 = clone(USDT10);
  v3.steps = v3.steps.map((s) => ({ id: s.id, kind: s.kind, data: s.items[0].data }));
  const p = planFromRelayQuote(v3, want(USDT_ARB, "10000000"));
  assert.equal(p.deposit.to, DEPOSITORY);
  assert.equal(p.approval.spender, DEPOSITORY);
});

test("no approval step (allowance already there): the deposit contract is the spender to check", () => {
  const q = clone(USDT10);
  q.steps = q.steps.filter((s) => s.id !== "approve");
  const p = planFromRelayQuote(q, want(USDT_ARB, "10000000"));
  assert.deepEqual(p.approval, { token: USDT_ARB.toLowerCase(), spender: DEPOSITORY, amount: "10000000" });
});

test("anything that would send the coin elsewhere, or not as ETH on Base to the same wallet, is refused", () => {
  const cases = {
    "deposit to another contract": (q) => (q.steps[1].items[0].data.to = "0x000000000000000000000000000000000000dEaD"),
    "approval to another spender": (q) =>
      (q.steps[0].items[0].data.data = q.steps[0].items[0].data.data.replace(DEPOSITORY.slice(2), "000000000000000000000000000000000000dead")),
    "unlimited approval": (q) => (q.steps[0].items[0].data.data = q.steps[0].items[0].data.data.slice(0, 74) + "f".repeat(64)),
    "another recipient": (q) => (q.details.recipient = "0x000000000000000000000000000000000000dEaD"),
    "output not ETH": (q) => (q.details.currencyOut.currency.address = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"),
    "output not on Base": (q) => (q.details.currencyOut.currency.chainId = 10),
    "another amount": (q) => (q.details.currencyIn.amount = "20000000"),
    "another network": (q) => (q.steps[1].items[0].data.chainId = 1),
    "another sender": (q) => (q.steps[1].items[0].data.from = "0x000000000000000000000000000000000000dEaD"),
    "value on a coin deposit": (q) => (q.steps[1].items[0].data.value = "1"),
    "a signature step": (q) => q.steps.push({ id: "authorize", kind: "signature", items: [{ data: {} }] }),
    "two deposits": (q) => q.steps.push(clone(q.steps[1])),
    "no request id": (q) => delete q.requestId,
  };
  for (const [name, tamper] of Object.entries(cases)) {
    const q = clone(USDT10);
    tamper(q);
    assert.throws(() => planFromRelayQuote(q, want(USDT_ARB, "10000000")), /Relay quote rejected/, name);
  }
  const e = clone(ETH);
  e.steps[0].items[0].data.value = "1";
  assert.throws(() => planFromRelayQuote(e, want(null, "5000000000000000")), /deposit value/);
});

test("the browser check before signing", () => {
  const p = planFromRelayQuote(USDT10, want(USDT_ARB, "10000000"));
  const q = {
    id: "c1", requestId: p.requestId, wallet: WALLET.toLowerCase(), chainId: 42161, token: USDT_ARB.toLowerCase(),
    symbol: "USDT", decimals: 6, amount: "10000000", usdIn: 10, feeUsd: 2.01, ethOut: p.ethOut, ethOutUsd: 8,
    approval: p.approval, deposit: p.deposit, sponsored: true,
  };
  assert.doesNotThrow(() => assertConvertQuote(q, WALLET));
  assert.throws(() => assertConvertQuote(q, "0x000000000000000000000000000000000000dEaD"), /wallet/);
  assert.throws(() => assertConvertQuote({ ...q, deposit: { ...q.deposit, to: "0x000000000000000000000000000000000000dead" } }), /contract/);
  assert.throws(() => assertConvertQuote({ ...q, deposit: { ...q.deposit, value: "5" } }), /value/);
  assert.throws(() => assertConvertQuote({ ...q, approval: { ...q.approval, amount: "99999999" } }), /approval amount/);
  assert.throws(() => assertConvertQuote({ ...q, chainId: 8453, deposit: { ...q.deposit, chainId: 8453 } }), /network/);
  assert.throws(() => assertConvertQuote({ ...q, token: null }), /value|approval/);
});

test("Relay errors by meaning", () => {
  assert.equal(relayErrorKind(400, { errorCode: "INVALID_INPUT_CURRENCY", message: "Invalid input or output currency" }), "no-route");
  assert.equal(relayErrorKind(400, { errorCode: "NO_SWAP_ROUTES_FOUND" }), "no-route");
  assert.equal(relayErrorKind(400, { errorCode: "AMOUNT_TOO_LOW", message: "Amount too low" }), "too-small");
  assert.equal(relayErrorKind(401, { errorCode: "UNAUTHORIZED_QUOTE" }), "upstream");
  assert.equal(relayErrorKind(429, {}), "upstream");
  assert.equal(relayErrorKind(500, {}), "upstream");
  assert.equal(relayErrorKind(0, null), "upstream");
});

test("Relay status", () => {
  const h = "0x" + "ab".repeat(32);
  assert.deepEqual(relayStatusOf({ status: "success", txHashes: [h], inTxHashes: [h] }), { state: "success", fillTx: h, inTxs: [h] });
  assert.equal(relayStatusOf({ status: "depositing" }).state, "pending");
  assert.equal(relayStatusOf({ status: "submitted" }).state, "pending");
  assert.equal(relayStatusOf({ status: "waiting" }).state, "waiting");
  assert.equal(relayStatusOf({ status: "refund" }).state, "refund");
  assert.equal(relayStatusOf({ status: "weird" }).state, "unknown");
  assert.equal(relayStatusOf({ status: "success", txHashes: ["nope"] }).fillTx, null);
});

test("v3 (with RELAY_API_KEY): the fee is fees.app.usd, signed; a zero approval first is skipped", () => {
  // shape per docs.relay.link/references/api/get-quote-v3 (2026-12-15): flat steps, fees.app = { usd, amount, amountFormatted }
  const v3 = clone(USDT10);
  v3.steps = v3.steps.map((s) => ({ id: s.id, action: "", description: "", kind: s.kind, status: "incomplete", data: s.items[0].data }));
  v3.fees = { app: { usd: "-2.008641", amount: "2008641", amountFormatted: "2.008641" } };
  const p = planFromRelayQuote(v3, want(USDT_ARB, "10000000"));
  assert.ok(p.appFeeUsd > 1.9 && p.appFeeUsd < 2.1, `fee read from v3: ${p.appFeeUsd}`);

  v3.fees.app.usd = "2.008641";
  assert.ok(planFromRelayQuote(v3, want(USDT_ARB, "10000000")).appFeeUsd > 1.9, "positive sign too");
  v3.fees.app.usd = null;
  assert.equal(planFromRelayQuote(v3, want(USDT_ARB, "10000000")).appFeeUsd, null, "unknown stays unknown (and is refused)");

  // USDT-style reset: approve(spender, 0), then approve(spender, amount)
  const reset = clone(v3);
  const zero = clone(reset.steps[0]);
  zero.data.data = zero.data.data.slice(0, -64) + "0".repeat(64);
  reset.steps.unshift(zero);
  reset.fees.app.usd = "-2.008641";
  const r = planFromRelayQuote(reset, want(USDT_ARB, "10000000"));
  assert.equal(r.approval.amount, "10000000");
  assert.equal(r.deposit.to, DEPOSITORY);
});

test("Relay's gas limit for the deposit is kept (the wallet's own estimate ran a swap out of gas)", () => {
  const withGas = (gas) => {
    const q = clone(ARB);
    q.steps[1].items[0].data.gas = gas;
    return planFromRelayQuote(q, want(ARB_ARB, "100000000000000000000")).deposit;
  };
  assert.equal(withGas(730472).gas, "730472", "a number, as on 2026-12-15");
  assert.equal(withGas("730472").gas, "730472");
  assert.equal(withGas("0xb2568").gas, "730472", "hex");
  assert.equal(withGas(5_000_000).gas, undefined, "absurd: left to the wallet");
  assert.equal(withGas("lots").gas, undefined);
  assert.equal(planFromRelayQuote(ARB, want(ARB_ARB, "100000000000000000000")).deposit.gas, undefined, "none given");

  const p = planFromRelayQuote(ARB, want(ARB_ARB, "100000000000000000000"));
  const quote = (gas) => ({
    id: "x", requestId: p.requestId, wallet: WALLET, chainId: 42161, token: ARB_ARB.toLowerCase(), symbol: "ARB", decimals: 18,
    amount: "100000000000000000000", usdIn: 10, feeUsd: 2, ethOut: p.ethOut, ethOutUsd: null,
    approval: p.approval, deposit: { ...p.deposit, ...(gas === undefined ? {} : { gas }) }, sponsored: false,
  });
  assert.doesNotThrow(() => assertConvertQuote(quote("730472"), WALLET));
  assert.throws(() => assertConvertQuote(quote("9000000"), WALLET), /gas/);
  assert.throws(() => assertConvertQuote(quote("12"), WALLET), /gas/);
});
