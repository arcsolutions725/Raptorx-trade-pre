// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";

const { formatFollowers, followersLabel, isXHandle, xAvatarUrl, isGeneratedUsername, xSyncDue, X_SYNC_EVERY_MS } =
  await import("./profile.ts");

test("follower counts read like X does", () => {
  assert.equal(formatFollowers(5234), "5.2K");
  assert.equal(formatFollowers(999), "999");
  assert.equal(formatFollowers(1_250_000), "1.3M");
  assert.equal(formatFollowers(10_000), "10K");
  assert.equal(formatFollowers(0), "0");
  assert.equal(formatFollowers(null), null);
  assert.equal(formatFollowers(-1), null);
  assert.equal(followersLabel(5234), "5.2K followers");
  assert.equal(followersLabel(1), "1 follower");
  assert.equal(followersLabel(undefined), null);
});

test("handles", () => {
  assert.ok(isXHandle("raptorx_ai"));
  assert.ok(isXHandle("A"));
  assert.ok(!isXHandle("@raptorx"));
  assert.ok(!isXHandle("this_is_far_too_long"));
  assert.ok(!isXHandle("bad-name"));
  assert.ok(!isXHandle(null));
});

test("profile picture: the 400x400 version, https only", () => {
  assert.equal(
    xAvatarUrl("https://pbs.twimg.com/profile_images/123/abc_normal.jpg"),
    "https://pbs.twimg.com/profile_images/123/abc_400x400.jpg",
  );
  assert.equal(
    xAvatarUrl("https://pbs.twimg.com/profile_images/123/abc_normal"),
    "https://pbs.twimg.com/profile_images/123/abc_400x400",
  );
  assert.equal(
    xAvatarUrl("https://pbs.twimg.com/profile_images/123/abc.png"),
    "https://pbs.twimg.com/profile_images/123/abc.png",
  );
  assert.equal(xAvatarUrl("http://pbs.twimg.com/a_normal.jpg"), null);
  assert.equal(xAvatarUrl("javascript:alert(1)"), null);
  assert.equal(xAvatarUrl(""), null);
});

test("generated usernames can be replaced, chosen ones can't", () => {
  assert.ok(isGeneratedUsername("Lion4821"));
  assert.ok(isGeneratedUsername("Griffin7"));
  assert.ok(isGeneratedUsername("User1765432109876"));
  assert.ok(!isGeneratedUsername("Lion"));
  assert.ok(!isGeneratedUsername("Lion48210"));
  assert.ok(!isGeneratedUsername("raptorx_ai"));
  assert.ok(!isGeneratedUsername("LionKing12"));
});

test("sync is due on a new, changed or removed X account, or after a day", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const fresh = new Date(now - 60_000).toISOString();
  const old = new Date(now - X_SYNC_EVERY_MS - 1).toISOString();
  assert.equal(xSyncDue("1", { xUserId: null, xSyncedAt: null }, now), true, "first link");
  assert.equal(xSyncDue("2", { xUserId: "1", xSyncedAt: fresh }, now), true, "another X account");
  assert.equal(xSyncDue(null, { xUserId: "1", xSyncedAt: fresh }, now), true, "unlinked");
  assert.equal(xSyncDue("1", { xUserId: "1", xSyncedAt: fresh }, now), false, "synced a minute ago");
  assert.equal(xSyncDue("1", { xUserId: "1", xSyncedAt: old }, now), true, "a day old");
  assert.equal(xSyncDue(null, { xUserId: null }, now), false, "no X at all");
  assert.equal(xSyncDue("1", null, now), false, "no RaptorX account yet");
});
