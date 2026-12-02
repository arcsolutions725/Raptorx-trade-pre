// A throwaway local Postgres for the end-to-end tests. Needs, once:
//   npm i --prefix scripts/e2e/.out --no-save embedded-postgres
// Keeps running until stopped. Any other local Postgres works too
// (E2E_DATABASE_URL, database name ending in _test).
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import { DB, OUT, out } from "./config.mjs";

let EmbeddedPostgres;
try {
  const req = createRequire(`${OUT}/package.json`);
  EmbeddedPostgres = (await import(pathToFileURL(req.resolve("embedded-postgres")).href)).default;
} catch {
  console.error("embedded-postgres is not installed: npm i --prefix scripts/e2e/.out --no-save embedded-postgres");
  process.exit(1);
}
const url = new URL(DB);
const dir = out("pgdata");
const fresh = !fs.existsSync(dir);
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  port: Number(url.port || 5432),
  persistent: true,
});
if (fresh) await pg.initialise();
await pg.start();
await pg.createDatabase(url.pathname.slice(1)).catch(() => {}); // exists
console.log("Postgres is ready");
const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
