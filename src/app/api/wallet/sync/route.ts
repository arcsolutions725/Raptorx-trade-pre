/**
 * POST (no body) -> WalletOverview. Reads the user's wallets from Privy on the
 * server, creates a Base wallet if they have none, and stores them. Call after
 * login and after an import.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { forgetViews } from "@/lib/trading/portfolio";
import { syncWallets } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`wallet-sync:${user.id}`, 10, 60_000);
    const overview = await syncWallets(user.id, privyId);
    forgetViews(user.id, privyId);
    return privateJson(overview);
  });
}
