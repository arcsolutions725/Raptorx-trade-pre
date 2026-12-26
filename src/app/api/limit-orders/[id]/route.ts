import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { getLimitOrder } from "@/lib/limitOrders/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-detail:${user.id}`, 60, 60_000);
    const { id } = await context.params;
    return privateJson(await getLimitOrder(user.id, id));
  });
}
