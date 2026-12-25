/**
 * POST { paused, reason? } pauses or resumes limit fills. Cron secret required.
 * Cancellation stays available while paused.
 */
import { requireCron } from "@/lib/http/cron";
import { handle, privateJson, readJson } from "@/lib/http/apiError";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    requireCron(request);
    const body = (await readJson(request)) as { paused?: unknown; reason?: unknown };
    const paused = body.paused === true;
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 200) : paused ? "Limit fills are paused." : null;
    const row = await prisma.limitOrderControl.upsert({
      where: { id: "global" },
      create: { id: "global", paused, reason },
      update: { paused, reason },
    });
    return privateJson({ paused: row.paused, reason: row.reason });
  });
}
