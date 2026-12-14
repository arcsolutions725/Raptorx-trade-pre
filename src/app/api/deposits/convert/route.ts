/** GET -> AnyDepositState: coins at the user's RaptorX address on other EVM networks, and recent conversions. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { anyDepositState } from "@/lib/anyDeposit/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`any-deposit-state:${user.id}`, 20, 60_000);
    return privateJson(await anyDepositState(user.id));
  });
}
