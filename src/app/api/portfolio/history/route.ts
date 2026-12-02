/** GET ?PortfolioHistoryQuery -> PortfolioHistory: value and PnL over time (the chart). */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { portfolioHistoryQuerySchema } from "@/lib/contracts/portfolio";
import { portfolioHistory } from "@/lib/trading/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`portfolio-history:${user.id}`, 60, 60_000);
    const q = parseOrThrow(portfolioHistoryQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    return privateJson(await portfolioHistory(user.id, privyId, q.wallet, q.range));
  });
}
