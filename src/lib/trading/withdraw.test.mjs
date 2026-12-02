// Withdrawal rules: where funds may go, what to warn about, how much can be
// sent, and the exact transaction the user signs.
// Run: node --import ./scripts/test-hooks.mjs --test src/lib/trading/withdraw.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, getAddress, keccak256 } from "viem";
import {
  isContractCode,
  lookalikeOf,
  maxSendable,
  networkFee,
  recipientProblem,
  withdrawWarnings,
} from "./withdrawRules.ts";
import { isExpectedWithdrawal, withdrawCall, withdrawRequestSchema } from "../contracts/withdraw.ts";
import { matchTransaction } from "./verify.ts";

const ETH = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const FROM = "0x27b172cb6fd4f1c2a1d0e9b5c3a4f8e2d1c0fe41";
const TO = getAddress("0xd8da6bf26964af9d7eed9e03e53415d37aa96045");
const problem = (to, over = {}) => recipientProblem({ to, from: FROM, token: ETH, ...over });

test("a normal address is fine, in any letter case", () => {
  assert.equal(problem(TO), null);
  assert.equal(problem(TO.toLowerCase()), null);
  assert.equal(problem("0x" + TO.slice(2).toUpperCase()), null);
});

test("a typo in a checksummed address is caught", () => {
  for (let i = 2; i < 42; i++) {
    const c = TO[i];
    const other = c === "1" ? "2" : "1";
    const typo = TO.slice(0, i) + other + TO.slice(i + 1);
    assert.match(problem(typo) ?? "", /typo/, `position ${i}`);
  }
  // Two characters swapped.
  const swapped = TO.slice(0, 5) + TO[6] + TO[5] + TO.slice(7);
  assert.match(problem(swapped) ?? "", /typo/);
});

test("funds never go to a burn, system or token address, or back to the sender", () => {
  for (const a of [
    "0x0000000000000000000000000000000000000000",
    "0x0000000000000000000000000000000000000001",
    "0x0000000000000000000000000000000000000100", // P-256 precompile
    "0x000000000000000000000000000000000000dead",
    "0xdead000000000000000000000000000000000000",
    "0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead".replace(/^0x(dead){6}/, "0x" + "0".repeat(24)),
    "0x00000000000000000000000000000000deadbeef",
  ]) assert.match(problem(a) ?? "", /never be recovered/, a);
  for (const a of [
    "0x4200000000000000000000000000000000000006", // WETH
    "0x4200000000000000000000000000000000000019",
    "0x4200000000000000000000000000000000000010",
    USDC.toLowerCase(),
    ETH.toLowerCase(),
    "0x0000000000001ff3684f28c67538d4d072c22734", // AllowanceHolder
  ]) assert.match(problem(a) ?? "", /would be lost/, a);
  assert.match(problem(FROM) ?? "", /sending from/);
  const token = "0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf";
  assert.match(problem(token, { token }) ?? "", /token's own contract/);
  assert.equal(problem(token), null); // another token's contract: only a warning (CONTRACT)
});

test("lookalike addresses (address poisoning) are spotted", () => {
  const known = [TO.toLowerCase(), FROM];
  const poison = "0x" + TO.slice(2, 6).toLowerCase() + "0".repeat(32) + TO.slice(-4).toLowerCase();
  assert.equal(lookalikeOf(poison, known), TO.toLowerCase());
  assert.equal(lookalikeOf(TO, known), null); // the real one
  assert.equal(lookalikeOf("0x1111111111111111111111111111111111111111", known), null);
});

test("warnings: contract, never used, lookalike", () => {
  const codes = (i) => withdrawWarnings({ isContract: false, unused: false, lookalike: null, ...i }).map((w) => w.code);
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ isContract: true }), ["CONTRACT"]);
  assert.deepEqual(codes({ unused: true }), ["UNUSED_ADDRESS"]);
  assert.deepEqual(codes({ unused: true, lookalike: TO }), ["LOOKALIKE", "UNUSED_ADDRESS"]);
  // A wallet with an EIP-7702 delegation is a wallet, not a contract.
  assert.equal(isContractCode("0xef0100" + "ab".repeat(20)), false);
  assert.equal(isContractCode("0x"), false);
  assert.equal(isContractCode(undefined), false);
  assert.equal(isContractCode("0x6080"), true);
});

test("max ETH leaves enough for the fee the node checks; tokens can be emptied", () => {
  const fee = networkFee({
    gas: BigInt(21_000),
    baseFeePerGas: BigInt(50_000_000_000), // a fee spike
    priorityFeePerGas: BigInt(1_000_000_000),
    l1Fee: BigInt(1_000_000_000_000),
  });
  const balance = BigInt("1000000000000000000");
  const max = maxSendable(balance, true, fee.reserveWei);
  assert.ok(max + BigInt(21_000) * fee.maxFeePerGas + BigInt(1_000_000_000_000) <= balance);
  assert.ok(fee.estimateWei < fee.reserveWei);
  // The base fee may rise by up to 12.5% per block before the user signs.
  assert.ok(fee.maxFeePerGas >= (BigInt(50_000_000_000) * BigInt(15)) / BigInt(10));
  assert.equal(maxSendable(BigInt(5), true, fee.reserveWei), BigInt(0));
  assert.equal(maxSendable(BigInt(5), false, fee.reserveWei), BigInt(5));
  // Never less than a small fixed reserve, however cheap Base is.
  const cheap = networkFee({ gas: BigInt(21_000), baseFeePerGas: BigInt(1), priorityFeePerGas: BigInt(1), l1Fee: BigInt(0) });
  assert.equal(cheap.reserveWei, BigInt(5_000_000_000_000));
});

test("the transaction is a plain ETH send or the token's transfer, nothing else", () => {
  assert.deepEqual(withdrawCall(ETH, TO, "123"), { to: TO.toLowerCase(), data: "0x", value: "123" });
  for (const raw of ["1", "1500000", (BigInt(2) ** BigInt(256) - BigInt(1)).toString()]) {
    const call = withdrawCall(USDC, TO, raw);
    assert.equal(call.to, USDC.toLowerCase());
    assert.equal(call.value, "0");
    assert.equal(call.data, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [TO, BigInt(raw)] }).toLowerCase());
  }
});

const quoteFor = (request, over = {}) => {
  const raw = request.amount === "max" ? "777" : request.amount;
  const call = withdrawCall(request.token, request.to, raw);
  return {
    chainId: 8453,
    to: request.to,
    token: { address: request.token },
    amount: { raw },
    transaction: { chainId: 8453, to: call.to, data: call.data, value: call.value },
    ...over,
  };
};

test("the browser's check accepts only what the user asked for", () => {
  for (const request of [
    { token: ETH, amount: "5", to: TO },
    { token: USDC, amount: "5", to: TO },
    { token: USDC, amount: "max", to: TO },
  ]) {
    const good = quoteFor(request);
    assert.equal(isExpectedWithdrawal(request, good), true);
    const tx = (o) => ({ ...good, transaction: { ...good.transaction, ...o } });
    const evil = "0x1111111111111111111111111111111111111111";
    for (const [why, bad] of Object.entries({
      "other chain": { ...good, chainId: 1 },
      "tx on another chain": tx({ chainId: 1 }),
      "other recipient named": { ...good, to: evil },
      "other token": { ...good, token: { address: evil } },
      "sent elsewhere": tx({ to: evil }),
      "other calldata": tx({ data: "0x095ea7b3" + "00".repeat(64) }), // approve
      "extra ETH": tx({ value: String(BigInt(good.transaction.value) + BigInt(1)) }),
      "another amount": quoteFor({ ...request, amount: "6" }, { to: request.to }),
    })) {
      if (why === "another amount" && request.amount === "max") continue;
      assert.equal(isExpectedWithdrawal(request, bad), false, why);
    }
    // The transfer pays someone else although everything else looks right.
    assert.equal(isExpectedWithdrawal(request, tx({ ...withdrawCall(request.token, evil, good.amount.raw) })), false);
  }
});

test("a sent transaction is recorded only when it's exactly the one prepared", () => {
  const call = withdrawCall(USDC, TO, "5");
  const row = { walletAddress: FROM, txTo: call.to, txDataHash: keccak256(call.data), txValue: "0" };
  const tx = { from: FROM, to: call.to, input: call.data, value: BigInt(0), chainId: 8453 };
  assert.equal(matchTransaction(row, tx).ok, true);
  assert.equal(matchTransaction(row, { ...tx, input: withdrawCall(USDC, TO, "6").data }).ok, false);
  assert.equal(matchTransaction(row, { ...tx, from: TO }).ok, false);
  assert.equal(matchTransaction(row, { ...tx, chainId: 1 }).ok, false);
  const eth = withdrawCall(ETH, TO, "5");
  const ethRow = { walletAddress: FROM, txTo: eth.to, txDataHash: keccak256("0x"), txValue: "5" };
  assert.equal(matchTransaction(ethRow, { from: FROM, to: TO, input: "0x", value: BigInt(5) }).ok, true);
  assert.equal(matchTransaction(ethRow, { from: FROM, to: TO, input: "0x", value: BigInt(6) }).ok, false);
});

test("requests: strict fields, positive whole amounts, letter case of the address kept", () => {
  const ok = withdrawRequestSchema.parse({ token: USDC, amount: "max", to: TO });
  assert.equal(ok.to, TO);
  assert.equal(ok.token, USDC.toLowerCase());
  for (const bad of [
    { token: USDC, amount: "0", to: TO },
    { token: USDC, amount: "-1", to: TO },
    { token: USDC, amount: "1.5", to: TO },
    { token: USDC, amount: "1e3", to: TO },
    { token: USDC, amount: "MAX", to: TO },
    { token: USDC, amount: "1", to: TO + "0" },
    { token: USDC, amount: "1", to: "vitalik.eth" },
    { token: USDC, amount: "1", to: ` ${TO}` },
    { token: USDC, amount: "1", to: TO, seedPhrase: "x" },
    { token: USDC, amount: "1", to: TO, from: FROM },
  ]) assert.equal(withdrawRequestSchema.safeParse(bad).success, false, JSON.stringify(bad));
});
