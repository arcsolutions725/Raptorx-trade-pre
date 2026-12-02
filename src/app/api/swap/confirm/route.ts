/**
 * POST SwapConfirmRequest -> SwapConfirmResponse. Reads the transaction on
 * Base, checks it against the quote, records the real amounts and awards
 * points once. Safe to repeat while "pending".
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { swapConfirmRequestSchema } from "@/lib/contracts/trading";
import { forgetViews } from "@/lib/trading/portfolio";
import { confirmSwap } from "@/lib/trading/swap";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`swap-confirm:${user.id}`, 120, 60_000);
    const body = parseOrThrow(swapConfirmRequestSchema, await readJson(request));
    const result = await confirmSwap(user.id, body.quoteId, body.txHash);
    if (result.status === "confirmed") forgetViews(user.id);
    return privateJson(result);
  });
}
