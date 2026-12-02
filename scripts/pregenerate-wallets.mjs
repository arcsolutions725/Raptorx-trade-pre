// Gives every existing RaptorX account a Privy Base (Ethereum) wallet, so old
// accounts have one before they next sign in. (New sign-ins get one from the
// wallet sync endpoint anyway.) Safe to re-run: Privy's createWallets returns
// the user's existing wallet instead of adding a second one.
//
// Dry run by default (only counts). Add --apply to create wallets.
//   node --env-file=.env scripts/pregenerate-wallets.mjs            # count
//   node --env-file=.env scripts/pregenerate-wallets.mjs --apply    # create
// Options: --limit N (stop after N users), --rate N (Privy calls/second, default 4).
//
// In staging, run scripts/staging-db-guard.mjs first (it refuses the
// production database). Prints counts only: no emails, ids or addresses.
import { PrismaClient } from "@prisma/client";
import { PrivyClient } from "@privy-io/server-auth";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
const limit = opt("--limit", Infinity);
const rate = Math.max(1, Math.min(10, opt("--rate", 4)));

const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const appSecret = process.env.PRIVY_APP_SECRET;
if (!appId || !appSecret || !process.env.DATABASE_URL) {
  console.error("Set NEXT_PUBLIC_PRIVY_APP_ID, PRIVY_APP_SECRET and DATABASE_URL (e.g. --env-file=.env).");
  process.exit(1);
}

const prisma = new PrismaClient();
const privy = new PrivyClient(appId, appSecret);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasEthEmbedded = (u) =>
  u.linkedAccounts.some((a) => a.type === "wallet" && a.chainType === "ethereum" && String(a.walletClientType ?? "").startsWith("privy"));

const counts = { checked: 0, alreadyHad: 0, missing: 0, created: 0, notInPrivy: 0, failed: 0 };
let cursor;
try {
  outer: for (;;) {
    const users = await prisma.user.findMany({
      where: { privyId: { not: null } },
      select: { id: true, privyId: true },
      orderBy: { id: "asc" },
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!users.length) break;
    for (const u of users) {
      if (counts.checked >= limit) break outer;
      counts.checked++;
      try {
        const pu = await privy.getUserById(u.privyId);
        await sleep(1000 / rate);
        if (hasEthEmbedded(pu)) {
          counts.alreadyHad++;
          continue;
        }
        counts.missing++;
        if (apply) {
          await privy.createWallets({ userId: u.privyId, createEthereumWallet: true });
          counts.created++;
          await sleep(1000 / rate);
        }
      } catch (err) {
        if (/not found|404/i.test(String(err?.message))) counts.notInPrivy++;
        else counts.failed++;
      }
      if (counts.checked % 100 === 0) console.log(JSON.stringify(counts));
    }
    cursor = users[users.length - 1].id;
  }
} finally {
  await prisma.$disconnect();
}
console.log(`${apply ? "APPLIED" : "DRY RUN (add --apply to create)"}: ${JSON.stringify(counts)}`);
