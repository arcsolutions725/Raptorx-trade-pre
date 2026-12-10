/**
 * POST /api/limitless/orders/cancel-batch  { address, orderIds: string[] }
 *   -> Limitless's answer { message, canceled?: string[], failed?: [{ orderId, reason, message }] }
 *
 * Cancels the wallet's orders through our partner token: POST /orders/cancel-batch?onBehalfOf=<profileId>
 * (needs the token's delegated_signing scope, docs api-reference/trading/cancel). Signed-in user, own wallet only.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { readJson, privateJson } from "@/lib/http/apiError";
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

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export async function POST(request: Request) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-cancel:${user.id}`, 30, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const input = (await readJson(request)) as { address?: unknown; orderIds?: unknown };
    const ids = input.orderIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50 || !ids.every((id) => typeof id === "string" && UUID.test(id))) {
      throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid order ids.");
    }
    const wallet = await requireUserWallet(privyId, input.address);
    const profileId = await requireSubAccount(wallet);

    const res = await limitlessPartnerFetch("POST", `/orders/cancel-batch?onBehalfOf=${profileId}`, {
      body: { orderIds: ids },
    });
    if (!res.ok && res.status !== 207) throw upstreamError(res, "cancel orders");
    return privateJson(res.json ?? { message: "Orders canceled successfully" });
  });
}
