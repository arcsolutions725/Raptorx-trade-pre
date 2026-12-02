// Starts the backend (next dev) for the end-to-end tests: throwaway database,
// test login key, test cron and webhook secrets.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CRON, DB, PORT, ROOT, RPC, out, webhookSecret } from "./config.mjs";

const child = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "dev", "--webpack", "-p", String(PORT)], {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    RAPTORX_ENV: "staging",
    DATABASE_URL: DB,
    PRIVY_VERIFICATION_KEY: fs.readFileSync(out("test-signing-key.pub.pem"), "utf8"),
    PRIVY_WEBHOOK_SECRET: webhookSecret(),
    CRON_SECRET: CRON,
    SWAP_FEE_BPS: "100",
    SWAP_FEE_RECIPIENT: "0x000000000000000000000000000000000000dEaD",
    PNL_SHARE_BASE_URL: `http://localhost:${PORT}`,
    BASE_RPC_URL: RPC,
  },
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
child.on("exit", (code) => process.exit(code ?? 0));
