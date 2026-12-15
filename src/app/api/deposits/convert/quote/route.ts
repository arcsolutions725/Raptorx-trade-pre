/** POST ConvertQuoteRequest -> ConvertQuote: the checked Relay transaction(s) that turn one coin into ETH on Base. */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { convertQuoteRequestSchema } from "@/lib/contracts/anyDeposit";
import { quoteConversion } from "@/lib/anyDeposit/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`any-deposit-quote:${user.id}`, 10, 60_000);
    const body = parseOrThrow(convertQuoteRequestSchema, await readJson(request));
    // "Try now" skips the wait after a failed try: a few times per 10 minutes is plenty
    if (body.retry) rateLimit(`any-deposit-retry:${user.id}`, 3, 10 * 60_000);
    return privateJson(await quoteConversion(user.id, body));
  });
}
