import { test } from "node:test";
import assert from "node:assert/strict";
import { uniqueStackItems, tradeHref, chartAddress } from "./items.ts";

test("uniqueStackItems keeps one ETH and fills in a later address", () => {
  const items = uniqueStackItems([
    { kind: "t", symbol: "ETH" },
    { kind: "m", question: "Will ETH rise?" },
    { kind: "t", symbol: "eth", address: "0x4200000000000000000000000000000000000006" },
    { kind: "m", question: "Will ETH rise?" },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, "t");
  assert.equal(items[0].address, "0x4200000000000000000000000000000000000006");
});

test("Trade ETH opens native ETH, not WETH", () => {
  assert.match(tradeHref({ kind: "t", symbol: "ETH", address: "0x4200000000000000000000000000000000000006" }), /0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE/i);
  assert.equal(chartAddress({ kind: "t", symbol: "ETH" }), "0x4200000000000000000000000000000000000006");
});
