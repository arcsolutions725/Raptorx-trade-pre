/** POST ConvertStatusRequest -> ConvertStatus: records what the wallet sent (or why it couldn't), then Relay's progress. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { convertStatusRequestSchema } from "@/lib/contracts/anyDeposit";
import { conversionStatus } from "@/lib/anyDeposit/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`any-deposit-status:${user.id}`, 60, 60_000);
    const body = parseOrThrow(convertStatusRequestSchema, await readJson(request));
    return privateJson(await conversionStatus(user.id, body));
  });
}
