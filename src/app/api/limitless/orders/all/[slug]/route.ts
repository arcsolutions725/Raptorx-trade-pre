/**
 * DELETE /api/limitless/orders/all/[slug]?address=0x…
 *   -> Limitless's answer { message, canceled?: string[], failed?: [...] }
 *
 * Cancels all of the wallet's orders in one market through our partner token:
 * DELETE /orders/all/{slug}?onBehalfOf=<profileId> (delegated_signing scope). Signed-in user, own wallet only.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import {
  isLimitlessTradingConfigured,
  LimitlessApiError,
  limitlessHandle,
  limitlessPartnerFetch,
  notConfigured,
  requireSubAccount,
  requireUserWallet,
  upstreamError,
} from "@/lib/limitless/partner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export async function DELETE(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-cancel:${user.id}`, 30, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const { slug } = await params;
    if (!slug || !SLUG.test(slug)) throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid market.");
    const wallet = await requireUserWallet(privyId, new URL(request.url).searchParams.get("address"));
    const profileId = await requireSubAccount(wallet);

    const res = await limitlessPartnerFetch("DELETE", `/orders/all/${encodeURIComponent(slug)}?onBehalfOf=${profileId}`);
    if (!res.ok && res.status !== 207) throw upstreamError(res, "cancel market orders");
    return privateJson(res.json ?? { message: "Orders canceled successfully" });
  });
}
