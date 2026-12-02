/** POST SetActiveWalletRequest -> WalletOverview. The address must be one of the user's wallets (else 403). */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { setActiveWalletRequestSchema } from "@/lib/contracts/trading";
import { forgetViews } from "@/lib/trading/portfolio";
import { setActiveWallet } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`wallet-active:${user.id}`, 20, 60_000);
    const body = parseOrThrow(setActiveWalletRequestSchema, await readJson(request));
    const overview = await setActiveWallet(user.id, body.address);
    forgetViews(user.id);
    return privateJson(overview);
  });
}
