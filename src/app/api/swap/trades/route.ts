/** GET ?TradesQuery -> TradesPage: the user's Buy/Sell history, newest first. */
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { tradesQuerySchema } from "@/lib/contracts/trading";
import { listTrades } from "@/lib/trading/trades";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`swap-trades:${user.id}`, 60, 60_000);
    const query = parseOrThrow(tradesQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const page = await listTrades(user.id, query);
    if (!page) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { cursor: "Invalid cursor" });
    return privateJson(page);
  });
}
