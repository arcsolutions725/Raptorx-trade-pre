import { NextResponse } from "next/server";
import { NO_STORE, handle } from "@/lib/http/apiError";
import { requireCron } from "@/lib/http/cron";
import { reportLimitCoverage } from "@/lib/limitOrders/coverage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  return handle(async () => {
    requireCron(request);
    return NextResponse.json(await reportLimitCoverage(), { headers: NO_STORE });
  });
}
