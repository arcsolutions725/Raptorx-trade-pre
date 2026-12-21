// Run: node --import ./scripts/test-hooks.mjs --test src/lib/profile/username.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanUsername, sniffImageType, usernameProblem } from "./username.ts";

test("usernames: length, characters and underscores", () => {
  assert.equal(usernameProblem("Raven_8413"), null);
  assert.equal(usernameProblem("abc"), null);
  assert.match(usernameProblem("ab"), /3 to 20/);
  assert.match(usernameProblem("a".repeat(21)), /3 to 20/);
  assert.match(usernameProblem("has space"), /letters, numbers/);
  assert.match(usernameProblem("dash-name"), /letters, numbers/);
  assert.match(usernameProblem("_lead"), /Underscores/);
  assert.match(usernameProblem("trail_"), /Underscores/);
  assert.match(usernameProblem("dou__ble"), /Underscores/);
});

test("usernames: staff and product names are reserved", () => {
  for (const n of ["RaptorX", "raptor_x", "RaptorX_Support", "admin", "Admin1", "support", "official_7", "the_admin", "Claw"]) {
    assert.match(usernameProblem(n) ?? "", /reserved/, n);
  }
  assert.equal(usernameProblem("Adminton"), null);
  // a user keeps the name they already have, whatever it is
  assert.equal(usernameProblem("Admin0000", "Admin0000"), null);
});

test("cleanUsername drops spaces and a leading @", () => {
  assert.equal(cleanUsername("  @jack_x "), "jack_x");
  assert.equal(cleanUsername(42), "");
});

test("sniffImageType reads the file's first bytes", () => {
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])), "image/png");
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(sniffImageType(webp), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg onload=alert(1)>")), null);
});
