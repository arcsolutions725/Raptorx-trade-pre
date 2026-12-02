/** GET ?SwapRequest -> SwapPrice: an indicative price for the active wallet (nothing to sign). */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { SLIPPAGE, swapRequestSchema } from "@/lib/contracts/trading";
import { prepareSwap, swapPrice } from "@/lib/trading/swap";
import { requireActiveWallet } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`swap-price:${user.id}`, 120, 60_000);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const input = parseOrThrow(swapRequestSchema, query);
    const taker = await requireActiveWallet(user.id);
    const ctx = await prepareSwap(input, taker, SLIPPAGE.defaultBps);
    return privateJson(await swapPrice(ctx));
  });
}
