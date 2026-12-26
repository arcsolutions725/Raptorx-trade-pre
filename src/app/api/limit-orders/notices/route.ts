import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { listLimitNotices, markLimitNoticesRead } from "@/lib/limitOrders/notices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-notices:${user.id}`, 60, 60_000);
    return privateJson(await listLimitNotices(user.id));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-notices-read:${user.id}`, 30, 60_000);
    const body = (await readJson(request)) as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string") : [];
    return privateJson(await markLimitNoticesRead(user.id, ids));
  });
}
