import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchPredictFunTimeseriesSeries } from "./fetchTimeseries.ts";
import { getPredictFunTimeseriesRange } from "./parsePriceChart.ts";

test("ALL still asks for daily buckets first", () => {
  assert.equal(getPredictFunTimeseriesRange("all").resolution, "1d");
});

test("ALL retries a finer bucket when daily history is a single point", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const parsed = new URL(String(url), "http://local.test");
    const resolution = parsed.searchParams.get("resolution");
    const series =
      resolution === "1d"
        ? [{ x: 1798675200, y: 77 }]
        : resolution === "1h"
          ? [
              { x: 1798675200, y: 76 },
              { x: 1798678800, y: 79 },
            ]
          : [];
    return {
      ok: true,
      json: async () => ({ success: true, data: { resolution, series } }),
    };
  };

  try {
    const series = await fetchPredictFunTimeseriesSeries("5304770", "all");
    assert.equal(series.length, 2);
    assert.equal(series[1].y, 79);
    assert.ok(calls.some((url) => url.includes("resolution=1d")));
    assert.ok(calls.some((url) => url.includes("resolution=1h")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ALL keeps daily history when it already has a path", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return {
      ok: true,
      json: async () => ({
        success: true,
        data: {
          resolution: "1d",
          series: [
            { x: 1798588800, y: 74 },
            { x: 1798675200, y: 77 },
          ],
        },
      }),
    };
  };

  try {
    const series = await fetchPredictFunTimeseriesSeries("5304770", "all");
    assert.equal(series.length, 2);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes("resolution=1d"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
