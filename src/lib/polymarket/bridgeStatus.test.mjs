// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { depositNotice, bridgeChainName, isBridgeDepositAddress, BRIDGE_RECENT_MS } = await import("./bridgeStatus.ts");

const NOW = 1_797_063_900_000;

// the owner's real deposit (2026-12-12): ETH on Ethereum, then the step on Polygon into pUSD
const ETH_DEPOSIT = [
  { fromChainId: "137", status: "COMPLETED", createdTimeMs: NOW - 200_000 },
  { fromChainId: "1", status: "COMPLETED", createdTimeMs: NOW - 230_000 },
];

test("a finished deposit names the network it was sent from, not the Polygon step", () => {
  assert.deepEqual(depositNotice(ETH_DEPOSIT, NOW), { kind: "arrived", chain: "Ethereum" });
});

test("anything still moving reads as on its way", () => {
  assert.deepEqual(depositNotice([{ fromChainId: "1", status: "DEPOSIT_DETECTED" }], NOW), {
    kind: "pending",
    chain: "Ethereum",
  });
  assert.deepEqual(
    depositNotice([{ fromChainId: "137", status: "PROCESSING", createdTimeMs: NOW }, ...ETH_DEPOSIT], NOW),
    { kind: "pending", chain: "Polygon" },
  );
});

test("old deposits and empty lists say nothing", () => {
  assert.equal(depositNotice([], NOW), null);
  assert.equal(
    depositNotice([{ fromChainId: "8453", status: "COMPLETED", createdTimeMs: NOW - BRIDGE_RECENT_MS - 1 }], NOW),
    null,
  );
});

test("a failed newest transfer is reported", () => {
  assert.deepEqual(
    depositNotice(
      [
        { fromChainId: "8453", status: "FAILED", createdTimeMs: NOW - 1_000 },
        { fromChainId: "1", status: "COMPLETED", createdTimeMs: NOW - 600_000 },
      ],
      NOW,
    ),
    { kind: "failed", chain: "Base" },
  );
});

test("chain names and address checks", () => {
  assert.equal(bridgeChainName("1151111081099710"), "Solana");
  assert.equal(bridgeChainName("8253038"), "Bitcoin");
  assert.equal(bridgeChainName("999999"), "another network");
  assert.ok(isBridgeDepositAddress("0x22F081802dDf74bdd6855D4F086aD0aB059F483d"));
  assert.ok(isBridgeDepositAddress("77JhNkYM3NQ7FwuDbCkAYmWqmNRZwwtWyvLW7nnx9GcS"));
  assert.ok(isBridgeDepositAddress("bc1qumc3856ywwhe727ks5xugu7c68xd6lq5rnwz9f"));
  assert.ok(!isBridgeDepositAddress("../../admin"));
  assert.ok(!isBridgeDepositAddress("0x123"));
});
