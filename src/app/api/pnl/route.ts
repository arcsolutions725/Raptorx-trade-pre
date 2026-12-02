/** GET ?PnlQuery -> PnlSummary: PnL of the user's RaptorX trades. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { pnlQuerySchema } from "@/lib/contracts/trading";
import { pnlSummary } from "@/lib/trading/pnl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`pnl:${user.id}`, 60, 60_000);
    const query = parseOrThrow(pnlQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    return privateJson(await pnlSummary(user.id, query.status));
  });
}
