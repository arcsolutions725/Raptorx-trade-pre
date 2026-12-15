// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { smallDepositsToTell, smallDepositMessage } = await import("./smallNotice.ts");

const coin = (over) => ({
  chainId: 4663,
  chainName: "Robinhood Chain",
  token: null,
  symbol: "ETH",
  name: "ETH",
  decimals: 18,
  balance: "1600000000000000",
  amount: "1600000000000000",
  usd: 5,
  logo: null,
  status: "small",
  failCode: null,
  retryAt: null,
  ...over,
});

test("a $5 deposit is told once, with what to do", () => {
  const first = smallDepositsToTell([coin()], {});
  assert.equal(first.fresh.length, 1);
  assert.deepEqual(first.told, { "4663:native": "1600000000000000" });
  const msg = smallDepositMessage(first.fresh, 10);
  assert.equal(msg.title, "Deposit under the $10 minimum");
  assert.equal(
    msg.text,
    "0.0016 ETH on Robinhood Chain ($5.00) wasn't converted. It's safe in your wallet: send more ETH on Robinhood Chain and it converts once the total reaches $10.",
  );
  // the next check (5 minutes later, another page, a reload) says nothing
  assert.equal(smallDepositsToTell([coin()], first.told).fresh.length, 0);
});

test("more of it arriving while still under the minimum is told again", () => {
  const { told } = smallDepositsToTell([coin()], {});
  const again = smallDepositsToTell([coin({ balance: "2500000000000000", amount: "2500000000000000", usd: 8 })], told);
  assert.equal(again.fresh.length, 1);
  assert.match(smallDepositMessage(again.fresh, 10).text, /^0\.0025 ETH on Robinhood Chain \(\$8\.00\)/);
});

test("no message for leftovers under $1, coins that will convert, or nothing at all", () => {
  assert.equal(smallDepositsToTell([coin({ usd: 0.4 })], {}).fresh.length, 0, "dust / POL beside the gas reserve");
  assert.equal(smallDepositsToTell([coin({ usd: null })], {}).fresh.length, 0);
  for (const status of ["ready", "converting", "needs-gas", "failed"]) {
    assert.equal(smallDepositsToTell([coin({ status, usd: 50 })], {}).fresh.length, 0, status);
  }
  assert.equal(smallDepositsToTell([], {}).fresh.length, 0);
});

test("several at once: one message", () => {
  const two = [coin(), coin({ chainId: 42161, chainName: "Arbitrum", token: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", symbol: "USDC", decimals: 6, balance: "4000000", amount: "4000000", usd: 4 })];
  const { fresh, told } = smallDepositsToTell(two, {});
  assert.equal(fresh.length, 2);
  assert.equal(Object.keys(told).length, 2);
  assert.match(smallDepositMessage(fresh, 10).text, /and 1 more weren't converted/);
});
