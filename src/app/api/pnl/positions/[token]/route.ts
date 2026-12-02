/** GET -> PositionDetail: one token's position and its trades. */
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { addressSchema } from "@/lib/contracts/trading";
import { positionDetail } from "@/lib/trading/pnl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`pnl:${user.id}`, 60, 60_000);
    const token = parseOrThrow(addressSchema, (await params).token);
    const detail = await positionDetail(user.id, token);
    if (!detail) throw new ApiError(404, "NOT_FOUND", "You have no RaptorX trades in this token.");
    return privateJson(detail);
  });
}
