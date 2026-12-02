// Shared by the end-to-end scripts: paths, test-only values and the guards that
// keep them away from any real database or the production Privy app.
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Upper-case drive letter: Next.js loads modules twice otherwise (Windows).
export const ROOT = path.resolve(import.meta.dirname, "../..").replace(/^[a-z]:/, (d) => d.toUpperCase());
export const OUT = path.join(ROOT, "scripts/e2e/.out"); // not in git
export const PORT = 3217;
export const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}`;
export const DB = process.env.E2E_DATABASE_URL ?? "postgresql://raptorx_test:local-test-only@127.0.0.1:54329/raptorx_test";
export const RPC = process.env.E2E_BASE_RPC_URL ?? "https://mainnet.base.org";
export const CRON = "e2e-cron-secret-0123456789";
export const require = createRequire(path.join(ROOT, "package.json"));

fs.mkdirSync(OUT, { recursive: true });

const db = new URL(DB);
if (!["127.0.0.1", "localhost"].includes(db.hostname) || !/_test$/.test(db.pathname)) {
  console.error("E2E_DATABASE_URL must be a local database whose name ends in _test (it is wiped). Stopped.");
  process.exit(1);
}

/** The staging .env (Privy staging app, 0x staging key). Values are never printed. */
export function readEnv() {
  const out = {};
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1").trim();
  }
  return out;
}
export const env = readEnv();
if (env.NEXT_PUBLIC_PRIVY_APP_ID === "cmf5h2uph01d3l20bhletcgbs") {
  console.error("The .env names the PRODUCTION Privy app. Stopped.");
  process.exit(1);
}

export const out = (name) => path.join(OUT, name);

/** A secret made once on this machine for the test webhook. */
export function webhookSecret() {
  const file = out("webhook-secret");
  if (!fs.existsSync(file)) fs.writeFileSync(file, `whsec_${crypto.randomBytes(24).toString("base64")}`);
  return fs.readFileSync(file, "utf8");
}
