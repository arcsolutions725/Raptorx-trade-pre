/** GET ?PortfolioQuery -> PortfolioSummary: holdings, value and PnL of the user's wallets. */
import { after } from "next/server";
import { requireUser } from "@/lib/auth/requireUser";
import { describeError, handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { portfolioQuerySchema } from "@/lib/contracts/portfolio";
import { portfolioSummary, recordSnapshots } from "@/lib/trading/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`portfolio:${user.id}`, 60, 60_000);
    const query = parseOrThrow(portfolioQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const summary = await portfolioSummary(user.id, privyId, query.wallet);
    // Opening the page also records this hour's point of the chart.
    after(() =>
      recordSnapshots(user.id, privyId).catch((err) => console.warn("[portfolio] snapshot failed:", describeError(err))),
    );
    return privateJson(summary);
  });
}
