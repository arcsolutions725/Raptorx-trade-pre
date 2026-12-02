/** GET -> WalletOverview: the user's Base wallets (contract: src/lib/contracts/trading.ts). */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { walletOverview } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`wallet:${user.id}`, 60, 60_000);
    return privateJson(await walletOverview(user.id));
  });
}
