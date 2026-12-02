/** GET ?WithdrawalsQuery -> WithdrawalsPage: the user's sent withdrawals, newest first. */
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { withdrawalsQuerySchema } from "@/lib/contracts/withdraw";
import { listWithdrawals } from "@/lib/trading/withdraw";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`withdrawals:${user.id}`, 60, 60_000);
    const query = parseOrThrow(withdrawalsQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const page = await listWithdrawals(user.id, query);
    if (!page) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { cursor: "Unknown cursor" });
    return privateJson(page);
  });
}
