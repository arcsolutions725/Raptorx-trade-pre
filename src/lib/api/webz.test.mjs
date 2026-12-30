import assert from "node:assert/strict";
import test from "node:test";
import { mapWebzPost } from "./webz.ts";

test("mapWebzPost keeps headline, source, summary, image, and category", () => {
  const item = mapWebzPost({
    title: "Fed holds rates steady",
    url: "https://example.com/fed",
    published: "2026-12-30T12:00:00.000Z",
    summary: "The Federal Reserve left rates unchanged.",
    categories: ["Economy, Business and Finance"],
    thread: {
      site: "example.com",
      site_title: "Example News",
      country: "US",
      main_image: "https://example.com/fed.jpg",
    },
  });
  assert.equal(item?.title, "Fed holds rates steady");
  assert.equal(item?.source, "Example News");
  assert.equal(item?.summary, "The Federal Reserve left rates unchanged.");
  assert.equal(item?.image, "https://example.com/fed.jpg");
  assert.equal(item?.category, "Economy, Business and Finance");
  assert.equal(item?.country, "US");
});

test("mapWebzPost drops posts without a usable URL or date", () => {
  assert.equal(mapWebzPost({ title: "No link", url: "notaurl", published: "2026-12-30T12:00:00.000Z" }), null);
  assert.equal(mapWebzPost({ title: "Bad date", url: "https://example.com/a", published: "nope" }), null);
});
