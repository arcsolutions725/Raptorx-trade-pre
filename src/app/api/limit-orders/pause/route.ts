/**
 * POST { paused, reason?, scope? } pauses or resumes limit fills.
 * scope is global, router, or token:<address>. Cron secret required.
 * Cancellation stays available while paused.
 */
import { requireCron } from "@/lib/http/cron";
import { ApiError, handle, privateJson, readJson } from "@/lib/http/apiError";
import { setLimitPause } from "@/lib/limitOrders/pause";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    requireCron(request);
    const body = (await readJson(request)) as { paused?: unknown; reason?: unknown; scope?: unknown };
    const paused = body.paused === true;
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 200) : paused ? "Limit fills are paused." : null;
    const scope = typeof body.scope === "string" ? body.scope : "global";
    try {
      return privateJson(await setLimitPause(scope, paused, reason));
    } catch (err) {
      throw new ApiError(400, "VALIDATION_FAILED", err instanceof Error ? err.message : "Invalid pause scope.");
    }
  });
}
