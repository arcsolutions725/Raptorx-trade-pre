/**
 * GET (Vercel cron, every 5 minutes): records trades and withdrawals whose
 * confirm call never came, settles pending ones, and drops unused quotes
 * (src/lib/trading/reconcile.ts). Needs "Authorization: Bearer <CRON_SECRET>";
 * closed when CRON_SECRET is unset. Answers with counts only, no user data.
 */
import { NextResponse } from "next/server";
import { NO_STORE, handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { reconcile } from "@/lib/trading/reconcile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    return NextResponse.json(await reconcile(240_000), { headers: NO_STORE });
  });
}
