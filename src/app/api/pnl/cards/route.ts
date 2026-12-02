/** POST CreatePnlCardRequest -> PnlCard (201): a public, shareable snapshot of one position or the portfolio. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { createPnlCardRequestSchema } from "@/lib/contracts/trading";
import { createCard } from "@/lib/trading/cards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`pnl-cards:${user.id}`, 30, 3_600_000);
    const body = parseOrThrow(createPnlCardRequestSchema, await readJson(request));
    return privateJson(await createCard(user, privyId, body), 201);
  });
}
