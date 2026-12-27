import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { previewLimitOrder } from "@/lib/limitOrders/service";
import { parseLimitQuote, type LimitMode } from "@/lib/limitOrders/math";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-preview:${user.id}`, 40, 60_000);
    const url = new URL(request.url);
    const token = url.searchParams.get("token") ?? "";
    const quote = parseLimitQuote(url.searchParams.get("quote"));
    const mode = (url.searchParams.get("mode") === "cap" ? "cap" : "price") as LimitMode;
    return privateJson(await previewLimitOrder(token, quote, mode));
  });
}
