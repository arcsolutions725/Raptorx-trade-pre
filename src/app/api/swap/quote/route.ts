/**
 * POST SwapQuoteRequest -> SwapQuote: a firm quote for the active wallet.
 * When an approval is needed, returns only the exact-amount approval to send;
 * after sending it, ask again with approvalTxHash.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { SLIPPAGE, swapQuoteRequestSchema } from "@/lib/contracts/trading";
import { createQuote, prepareSwap } from "@/lib/trading/swap";
import { requireActiveWallet } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 45; // may wait up to 20 s for an approval to be mined, then a few s for 0x to see it

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`swap-quote:${user.id}`, 30, 60_000);
    const { approvalTxHash, ...input } = parseOrThrow(swapQuoteRequestSchema, await readJson(request));
    const taker = await requireActiveWallet(user.id);
    const ctx = await prepareSwap(input, taker, SLIPPAGE.defaultBps);
    return privateJson(await createQuote(user.id, ctx, approvalTxHash));
  });
}
