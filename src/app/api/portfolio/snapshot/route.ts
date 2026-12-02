/**
 * GET (Vercel cron, hourly): records the hour's portfolio value of every user
 * with something in it, for the chart, and drops old points. Needs
 * "Authorization: Bearer <CRON_SECRET>"; closed when CRON_SECRET is unset.
 * Safe to repeat: users already recorded this hour are skipped. Answers with
 * counts only, no user data.
 */
import { NextResponse } from "next/server";
import { NO_STORE, describeError, handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { startOfHour } from "@/lib/pnl/history";
import { pruneSnapshots, recordSnapshots, usersToSnapshot } from "@/lib/trading/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const BATCH = 400;
const CONCURRENCY = 4;
const TIME_BUDGET_MS = 240_000;

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    const started = Date.now();
    const users = await usersToSnapshot(startOfHour(new Date()), BATCH);
    let next = 0;
    let recorded = 0;
    let failed = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < users.length && Date.now() - started < TIME_BUDGET_MS) {
          const u = users[next++];
          try {
            recorded += await recordSnapshots(u.userId, u.privyId);
          } catch (err) {
            failed += 1;
            console.warn("[portfolio] snapshot failed:", describeError(err));
          }
        }
      }),
    );
    const pruned = await pruneSnapshots();
    return NextResponse.json({ users: users.length, done: next, recorded, failed, pruned }, { headers: NO_STORE });
  });
}
