// Run with: npm test
// Referrals and trade cards (designer PR #7, 2026-12-07): referral code rules, the referred trader's status, the
// earnings-later program (no tiers or rates promised), and the trade card store the live feed waits on.
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  REFERRAL_PROGRAM,
  normalizeReferralCode,
  referralLink,
  referredStatus,
  tierFor,
} = await import("./program.ts");
const tc = await import("../tradeCard.ts");

test("referral codes: 4-16 letters or numbers, stored upper case", () => {
  assert.equal(normalizeReferralCode("alex99"), "ALEX99");
  assert.equal(normalizeReferralCode("  J98A "), "J98A");
  assert.equal(normalizeReferralCode("abc"), null);
  assert.equal(normalizeReferralCode("a".repeat(17)), null);
  assert.equal(normalizeReferralCode("has space"), null);
  assert.equal(normalizeReferralCode("bad-dash"), null);
  assert.equal(normalizeReferralCode(42), null);
});

test("invite links keep ?referralcode=", () => {
  assert.equal(referralLink("AB12CD"), "https://raptorx.trade/?referralcode=AB12CD");
  assert.equal(
    referralLink("AB12CD", "https://raptorx-trade-pre-seven.vercel.app/"),
    "https://raptorx-trade-pre-seven.vercel.app/?referralcode=AB12CD",
  );
});

test("referred status: new, active in 30 days, inactive after", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  assert.equal(referredStatus(null, now), "new");
  assert.equal(referredStatus(new Date(now - 2 * 86_400_000), now), "active");
  assert.equal(referredStatus(new Date(now - 30 * 86_400_000).toISOString(), now), "active");
  assert.equal(referredStatus(new Date(now - 31 * 86_400_000), now), "inactive");
});

test("earnings are not live and no tiers or minimum are promised yet", () => {
  assert.equal(REFERRAL_PROGRAM.earningsLive, false);
  assert.equal(REFERRAL_PROGRAM.tiers.length, 0);
  assert.equal(REFERRAL_PROGRAM.minClaimUsd, null);
  assert.equal(tierFor(50), null);
});

test("tiers pick the highest one reached (once the program has them)", () => {
  const tiers = [
    { name: "A", minActive: 0, sharePct: 10, color: "#fff" },
    { name: "B", minActive: 10, sharePct: 20, color: "#fff" },
  ];
  assert.equal(tierFor(0, tiers)?.name, "A");
  assert.equal(tierFor(9, tiers)?.name, "A");
  assert.equal(tierFor(10, tiers)?.name, "B");
});

test("trade card: shows, holds the live feed, hides the trader's own swap, closes", () => {
  let calls = 0;
  const off = tc.subscribeTradeCard(() => calls++);
  tc.showTradeCard({ side: "buy", sym: "vvv", usd: 500, qty: "25.28", price: 19.78 });
  const card = tc.getTradeCard();
  assert.equal(card?.sym, "vvv");
  assert.equal(calls, 1);
  assert.ok(tc.activityHeldUntil() > Date.now() + 5_000);
  assert.equal(tc.isOwnRecentTrade("VVV", new Date().toISOString()), true);
  assert.equal(tc.isOwnRecentTrade("AERO", new Date().toISOString()), false);
  assert.equal(tc.isOwnRecentTrade("VVV", new Date(Date.now() - 10 * 60_000).toISOString()), false);
  tc.closeTradeCard();
  assert.equal(tc.getTradeCard(), null);
  assert.ok(tc.activityHeldUntil() <= Date.now());
  off();
});

test("trade card: needs a token or a market", () => {
  tc.showTradeCard({ side: "buy", usd: 10 });
  assert.equal(tc.getTradeCard(), null);
  tc.showTradeCard({ side: "sell", usd: 12.5, market: "Fed cuts in December?", outcome: "No", venue: "kalshi" });
  assert.equal(tc.getTradeCard()?.outcome, "No");
  tc.closeTradeCard();
});
