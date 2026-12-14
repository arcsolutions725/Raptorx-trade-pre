// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { resolveAllModeCategory } = await import("./allModeCategory.ts");

// The venues' lists as /api/{kalshi,polymarket}/categories and /api/limitless/navigation gave them (2026-12-14)
const lists = {
  kalshi: {
    "Climate and Weather": ["Climate change", "Cold", "Daily temperature"],
    Commodities: ["Agriculture", "Copper", "Gold"],
    Companies: ["App downloads", "CEOs"],
    Crypto: ["15 min", "Bitcoin"],
    Economics: ["Fed", "GDP"],
    Entertainment: ["Awards"],
    Financials: ["Auto"],
    Mentions: ["Earnings"],
    "Science and Technology": ["AI"],
    Sports: ["Basketball"],
  },
  polymarket: {
    Politics: ["politics"],
    Sports: ["sports"],
    Crypto: ["crypto"],
    Finance: ["finance"],
    Culture: ["pop-culture"],
    Economy: ["economy"],
    Mentions: ["mention-markets"],
    Geopolitics: ["geopolitics"],
  },
  limitless: {
    Crypto: ["crypto"],
    Sport: ["sport"],
    Esports: ["esports"],
    Finance: ["finance"],
    Politics: ["politics"],
    "Korean Market": ["korean-market"],
  },
};

test("Climate and Weather: Kalshi's own name, Polymarket's weather tag, Limitless left out", () => {
  assert.deepEqual(resolveAllModeCategory("climate and weather", lists), {
    kalshi: "Climate and Weather",
    polymarket: "weather",
    limitless: null,
  });
});

test("Commodities: Kalshi + the Polymarket tag of the same name; Limitless has none", () => {
  assert.deepEqual(resolveAllModeCategory("Commodities", lists), {
    kalshi: "Commodities",
    polymarket: "commodities",
    limitless: null,
  });
});

test("a category every venue has", () => {
  assert.deepEqual(resolveAllModeCategory("crypto", lists), {
    kalshi: "Crypto",
    polymarket: "crypto",
    limitless: "crypto",
  });
});

test("the venues' other names for the same topic", () => {
  assert.deepEqual(resolveAllModeCategory("sports", lists), { kalshi: "Sports", polymarket: "sports", limitless: "sport" });
  assert.deepEqual(resolveAllModeCategory("finance", lists), { kalshi: "Financials", polymarket: "finance", limitless: "finance" });
  assert.deepEqual(resolveAllModeCategory("companies", lists).polymarket, "business");
  assert.deepEqual(resolveAllModeCategory("mentions", lists).polymarket, "mention-markets");
  assert.deepEqual(resolveAllModeCategory("culture", lists), { kalshi: "Entertainment", polymarket: "pop-culture", limitless: null });
});

test("a Limitless-only category leaves Kalshi out; a name with spaces finds the slug", () => {
  assert.deepEqual(resolveAllModeCategory("korean market", lists), {
    kalshi: null,
    polymarket: "korean-market",
    limitless: "korean-market",
  });
  assert.equal(resolveAllModeCategory("geopolitics", lists).kalshi, null);
});

test("no category: nothing to resolve", () => {
  assert.deepEqual(resolveAllModeCategory("all", lists), { kalshi: null, polymarket: null, limitless: null });
  assert.deepEqual(resolveAllModeCategory("  ", lists), { kalshi: null, polymarket: null, limitless: null });
});

test("lists still loading: Limitless is left out rather than listing everything", () => {
  const r = resolveAllModeCategory("climate and weather", { kalshi: {}, polymarket: {}, limitless: {} });
  assert.equal(r.limitless, null);
  assert.equal(r.kalshi, null);
});
