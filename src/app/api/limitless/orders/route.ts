/**
 * POST /api/limitless/orders  { order (EIP-712 signed by the user's wallet), orderType, marketSlug, postOnly? }
 *   -> LimitlessPlacedOrder
 *
 * Programmatic API, EOA partner flow (developers/programmatic-api): the browser builds and signs the order
 * with the user's own wallet; here we check the caller is our signed-in user and the order's maker/signer is
 * one of their wallets, resolve that wallet's Limitless sub-account, and submit with our HMAC token and
 * `ownerId` = `onBehalfOf` = the sub-account's profile id. The secret never leaves the server.
 *
 * Errors: { error, code } with code NOT_CONFIGURED (no partner token yet), NEEDS_ACCOUNT (first trade: create
 * the sub-account, then resend), ACCOUNT_TAKEN, FEE_RATE_MISMATCH (+ expectedFeeRateBps: sign again with it),
 * TRADING_PAUSED (maintenance), REJECTED (Limitless refused it; message says why), and the shared codes.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { readJson, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { executionTotals, type LimitlessPlacedOrder } from "@/lib/limitless/contract";
import { parseLimitlessOrderRequest, partnerOrderBody } from "@/lib/limitless/order";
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

export async function POST(request: Request) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-order:${user.id}`, 30, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const parsed = parseLimitlessOrderRequest(await readJson(request));
    if (!parsed.ok) throw new LimitlessApiError(400, "VALIDATION_FAILED", parsed.error);
    const req = parsed.value;

    // the maker (= signer) must be the signed-in user's wallet; then its sub-account
    const wallet = await requireUserWallet(privyId, req.order.maker);
    const profileId = await requireSubAccount(wallet);

    const res = await limitlessPartnerFetch("POST", "/orders", { body: partnerOrderBody(req, profileId) });
    if (!res.ok) throw upstreamError(res, "create order");

    const execution = res.json?.execution ?? {};
    const totals = executionTotals(execution);
    const body: LimitlessPlacedOrder = {
      orderId: typeof res.json?.order?.id === "string" ? res.json.order.id : null,
      matched: execution.matched === true,
      settlementStatus: typeof execution.settlementStatus === "string" ? execution.settlementStatus : null,
      eligibleAt: typeof execution.eligibleAt === "string" ? execution.eligibleAt : null,
      ...totals,
    };
    return privateJson(body);
  });
}
