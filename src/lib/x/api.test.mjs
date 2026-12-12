// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { fetchXUser, xApiConfigured } = await import("./api.ts");

/** Replaces fetch for one test; returns the calls made. */
function mockFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url));
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("no X_BEARER_TOKEN: no call, no data", async () => {
  delete process.env.X_BEARER_TOKEN;
  const m = mockFetch(() => json(200, {}));
  try {
    assert.equal(xApiConfigured(), false);
    assert.equal(await fetchXUser("123", "someone"), null);
    assert.equal(m.calls.length, 0);
  } finally {
    m.restore();
  }
});

test("reads followers, handle, name and picture by id, with the Bearer token", async () => {
  process.env.X_BEARER_TOKEN = "test-token";
  const m = mockFetch(() =>
    json(200, {
      data: {
        id: "2244994945",
        username: "XDevelopers",
        name: "Developers",
        profile_image_url: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
        public_metrics: { followers_count: 5234, following_count: 10 },
      },
    }),
  );
  try {
    const u = await fetchXUser("2244994945", "XDevelopers");
    assert.deepEqual(u, {
      id: "2244994945",
      username: "XDevelopers",
      name: "Developers",
      avatarUrl: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
      followers: 5234,
    });
    assert.equal(m.calls.length, 1);
    assert.equal(m.calls[0].url, "https://api.x.com/2/users/2244994945?user.fields=public_metrics,profile_image_url");
    assert.equal(m.calls[0].init.headers.authorization, "Bearer test-token");
  } finally {
    m.restore();
    delete process.env.X_BEARER_TOKEN;
  }
});

test("an id X doesn't know falls back to the handle; errors give null", async () => {
  process.env.X_BEARER_TOKEN = "test-token";
  const m = mockFetch((url) =>
    url.includes("/users/by/username/")
      ? json(200, { data: { id: "9", username: "found", public_metrics: { followers_count: 12 } } })
      : json(200, { errors: [{ title: "Not Found Error" }] }),
  );
  try {
    const u = await fetchXUser("123", "found");
    assert.equal(u?.followers, 12);
    assert.equal(m.calls.length, 2);
  } finally {
    m.restore();
  }
  const m2 = mockFetch(() => json(429, { title: "Too Many Requests" }));
  try {
    assert.equal(await fetchXUser("123", null), null, "out of credits / rate limited");
    assert.equal(await fetchXUser("not-a-number", "bad-handle!"), null, "nothing valid to look up");
  } finally {
    m2.restore();
    delete process.env.X_BEARER_TOKEN;
  }
});
