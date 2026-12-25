/**
 * GET (cron): watch open limit orders, expire old ones, and fill when a fresh
 * route meets the signed limit. Needs Authorization: Bearer <CRON_SECRET>.
 */
import { NextResponse } from "next/server";
import { NO_STORE, handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { evaluateOpenLimitOrders } from "@/lib/limitOrders/evaluate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    return NextResponse.json(await evaluateOpenLimitOrders(), { headers: NO_STORE });
  });
}
