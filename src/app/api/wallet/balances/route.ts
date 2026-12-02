/** GET ?WalletBalancesQuery -> WalletBalances for the user's active wallet. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { walletBalancesQuerySchema } from "@/lib/contracts/trading";
import { walletBalances } from "@/lib/trading/balances";
import { requireActiveWallet } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`wallet-balances:${user.id}`, 60, 60_000);
    const query = parseOrThrow(walletBalancesQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const wallet = await requireActiveWallet(user.id);
    return privateJson(await walletBalances(user.id, wallet, query.token));
  });
}
