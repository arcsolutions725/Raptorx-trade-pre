import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { replaceLimitOrder } from "@/lib/limitOrders/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-replace:${user.id}`, 20, 60_000);
    const { id } = await context.params;
    return privateJson(await replaceLimitOrder(user.id, id));
  });
}
