/** GET ?PortfolioPerformanceQuery -> PortfolioPerformance: PnL over a period (the share card preview). */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { portfolioPerformanceQuerySchema } from "@/lib/contracts/portfolio";
import { portfolioPerformance } from "@/lib/trading/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`portfolio-performance:${user.id}`, 60, 60_000);
    const q = parseOrThrow(portfolioPerformanceQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    return privateJson(await portfolioPerformance(user.id, privyId, q.wallet, q.period));
  });
}
