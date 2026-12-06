// Run with: npm test
// Polymarket Data API v2 rows → the v1 shape the screens read, and the geoblock levels (close-only vs blocked).
import { test } from "node:test";
import assert from "node:assert/strict";

const { toV1Position, toV1Trade, toV1Holder } = await import("./dataApiV2.ts");
const { classifyGeoblock } = await import("../../hooks/useGeoblock.ts");

// a live v2 row (2026-12-05), trimmed
const row = {
  proxy_wallet: "0x834a2c2cc6bfcc5652ed2a893b4aecedfd647e77", token_id: "1120073", condition_id: "0x3b01",
  current_size: 254779.8291, avg_price: 0.3467, entry_cost_usdc: 88333.6551, current_price: 0.4235,
  current_value: 107899.2576, total_size: 261522.5691, realized_pnl: -936.1948, unrealized_pnl: 19565.6024,
  percent_pnl: 22.1496, percent_realized_pnl: 19.0003, redeemable: false, mergeable: false, negative_risk: true,
  title: "Will Satoshi move any Bitcoin in 2026?", slug: "s", icon: "i", event_id: "153719", event_slug: "e",
  outcome: "Yes", outcome_index: 0, opposite_outcome: "No", opposite_token_id: "6947", end_date: "2027-01-01",
};

test("v2 position → v1 row (size, prices, pnl, ids, neg-risk)", () => {
  const p = toV1Position(row);
  assert.equal(p.proxyWallet, row.proxy_wallet);
  assert.equal(p.asset, "1120073");
  assert.equal(p.conditionId, "0x3b01");
  assert.equal(p.size, 254779.8291);
  assert.equal(p.avgPrice, 0.3467);
  assert.equal(p.curPrice, 0.4235);
  assert.equal(p.currentValue, 107899.2576);
  assert.equal(p.initialValue, 88333.6551);
  assert.equal(p.cashPnl, 19565.6024);
  assert.equal(p.negativeRisk, true);
  assert.equal(p.oppositeAsset, "6947");
  assert.equal(p.eventId, "153719");
});

test("v2 trade and holder rows keep the v1 field names", () => {
  const t = toV1Trade({ proxy_wallet: "0x9", side: "BUY", token_id: "1", condition_id: "0xc", size: 670, price: 0.43, timestamp: 1796495065, outcome: "Yes", outcome_index: 0, profile_image: "p", transaction_hash: "0xh" });
  assert.deepEqual([t.proxyWallet, t.side, t.asset, t.size, t.price, t.outcome, t.profileImage, t.transactionHash], ["0x9", "BUY", "1", 670, 0.43, "Yes", "p", "0xh"]);
  const h = toV1Holder({ proxy_wallet: "0x8", amount: 254779.82, name: "n", outcome_index: 1 });
  assert.deepEqual([h.proxyWallet, h.amount, h.name, h.outcomeIndex], ["0x8", 254779.82, "n", 1]);
});

test("geoblock: OFAC blocks everything, other blocked places are close-only, others trade", () => {
  assert.deepEqual(classifyGeoblock({ blocked: true, country: "SG", region: "" }), { fullyBlocked: false, closeOnly: true });
  assert.deepEqual(classifyGeoblock({ blocked: true, country: "US", region: "CA" }), { fullyBlocked: false, closeOnly: true });
  assert.deepEqual(classifyGeoblock({ blocked: true, country: "IR", region: "" }), { fullyBlocked: true, closeOnly: false });
  assert.deepEqual(classifyGeoblock({ blocked: true, country: "UA", region: "43" }), { fullyBlocked: true, closeOnly: false });
  assert.deepEqual(classifyGeoblock({ blocked: false, country: "MY", region: "" }), { fullyBlocked: false, closeOnly: false });
  assert.deepEqual(classifyGeoblock(null), { fullyBlocked: false, closeOnly: false });
});
