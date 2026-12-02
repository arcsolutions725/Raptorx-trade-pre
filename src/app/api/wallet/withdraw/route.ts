/**
 * GET ?WithdrawOptionsQuery -> WithdrawOptions: what the active wallet can send.
 * POST WithdrawRequest -> WithdrawQuote: the exact transaction for the active
 * wallet to sign. Nothing is signed or sent here.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { withdrawOptionsQuerySchema, withdrawRequestSchema } from "@/lib/contracts/withdraw";
import { requireActiveWallet } from "@/lib/trading/wallets";
import { prepareWithdrawal, withdrawOptions } from "@/lib/trading/withdraw";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`withdraw-options:${user.id}`, 60, 60_000);
    const query = parseOrThrow(withdrawOptionsQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const wallet = await requireActiveWallet(user.id);
    return privateJson(await withdrawOptions(wallet, query.token));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`withdraw:${user.id}`, 20, 60_000);
    const input = parseOrThrow(withdrawRequestSchema, await readJson(request));
    const wallet = await requireActiveWallet(user.id);
    return privateJson(await prepareWithdrawal(user.id, wallet, input));
  });
}
