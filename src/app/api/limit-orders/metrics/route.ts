import { NextResponse } from "next/server";
import { NO_STORE, handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { limitOrderMetrics } from "@/lib/limitOrders/metrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    return NextResponse.json(await limitOrderMetrics(), { headers: NO_STORE });
  });
}
