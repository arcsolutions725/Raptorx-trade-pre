// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { isKalshiTicker, kalshiSeriesUrl, kalshiEventUrl, parseKalshiSeriesSlug } = await import("./links.ts");

test("series and event urls are lowercase kalshi.com paths", () => {
  assert.equal(kalshiSeriesUrl("KXFEDDECISION"), "https://kalshi.com/markets/kxfeddecision");
  assert.equal(
    kalshiEventUrl("KXELONMARS", "elon-mars", "KXELONMARS-99"),
    "https://kalshi.com/markets/kxelonmars/elon-mars/kxelonmars-99",
  );
});

test("slug comes from kalshi.com's redirect of the series page", () => {
  // the real redirect, 2026-12-11
  assert.equal(parseKalshiSeriesSlug("/markets/kxelonmars/elon-mars/kxelonmars-99", "KXELONMARS"), "elon-mars");
  assert.equal(
    parseKalshiSeriesSlug("https://kalshi.com/markets/kxfeddecision/fed-meeting/kxfeddecision-27jan?x=1", "KXFEDDECISION"),
    "fed-meeting",
  );
  assert.equal(parseKalshiSeriesSlug("https://www.kalshi.com/markets/kxbtcd/bitcoin-price/kxbtcd-26dec1117/", "kxbtcd"), "bitcoin-price");
});

test("redirects that aren't this series' event page give no slug", () => {
  assert.equal(parseKalshiSeriesSlug(null, "KXA"), null);
  assert.equal(parseKalshiSeriesSlug("/markets/kxelonmars", "KXELONMARS"), null, "series page only");
  assert.equal(parseKalshiSeriesSlug("/markets/other/elon-mars/other-99", "KXELONMARS"), null, "another series");
  assert.equal(parseKalshiSeriesSlug("https://evil.example/markets/kxa/slug/kxa-1", "KXA"), null, "another host");
  assert.equal(parseKalshiSeriesSlug("/login?next=/markets/kxa/s/kxa-1", "KXA"), null);
  assert.equal(parseKalshiSeriesSlug("/markets/kxa/bad%20slug/kxa-1", "KXA"), null, "odd characters");
});

test("ticker check", () => {
  assert.ok(isKalshiTicker("KXFEDDECISION-27MAR"));
  assert.ok(isKalshiTicker("KXBTCD-25DEC1117"));
  assert.ok(!isKalshiTicker(""));
  assert.ok(!isKalshiTicker("a/b"));
  assert.ok(!isKalshiTicker("x".repeat(81)));
  assert.ok(!isKalshiTicker(undefined));
});
