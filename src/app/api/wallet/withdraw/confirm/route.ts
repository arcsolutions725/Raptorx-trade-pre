/**
 * POST WithdrawConfirmRequest -> WithdrawConfirmResponse. Reads the transaction
 * on Base, checks it's exactly the one prepared, and records it. Safe to repeat
 * while "pending".
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import { withdrawConfirmRequestSchema } from "@/lib/contracts/withdraw";
import { forgetViews } from "@/lib/trading/portfolio";
import { confirmWithdrawal } from "@/lib/trading/withdraw";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`withdraw-confirm:${user.id}`, 120, 60_000);
    const body = parseOrThrow(withdrawConfirmRequestSchema, await readJson(request));
    const result = await confirmWithdrawal(user.id, body.withdrawalId, body.txHash, {
      ipAddress: clientIp(request),
      userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
    });
    if (result.status === "confirmed") forgetViews(user.id);
    return privateJson(result);
  });
}
