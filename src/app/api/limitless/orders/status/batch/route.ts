/**
 * POST /api/limitless/orders/status/batch  { address, items: [{ orderId }] }  -> { results: LimitlessOrderStatus[] }
 *
 * The latest execution state of the wallet's orders (e.g. a market order held by the taker delay):
 * POST /orders/status/batch with header x-on-behalf-of: <profileId> (delegated_signing scope).
 * Signed-in user, own wallet only.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { readJson, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { executionTotals, type LimitlessOrderStatus } from "@/lib/limitless/contract";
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
    rateLimit(`limitless-status:${user.id}`, 60, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const input = (await readJson(request)) as { address?: unknown; items?: unknown };
    const items = input.items;
    if (
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > 50 ||
      !items.every((i) => i && typeof i === "object" && typeof (i as { orderId?: unknown }).orderId === "string" && UUID.test((i as { orderId: string }).orderId))
    ) {
      throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid order ids.");
    }
    const wallet = await requireUserWallet(privyId, input.address);
    const profileId = await requireSubAccount(wallet);

    const orderIds = (items as { orderId: string }[]).map((i) => i.orderId);
    const res = await limitlessPartnerFetch("POST", "/orders/status/batch", {
      body: { items: orderIds.map((orderId) => ({ orderId })) },
      headers: { "x-on-behalf-of": String(profileId) },
    });
    if (!res.ok) throw upstreamError(res, "order status");

    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const rows: any[] = Array.isArray(res.json?.results) ? res.json.results : [];
    const results: LimitlessOrderStatus[] = orderIds.map((orderId, index) => {
      const r = rows.find((x) => x?.index === index) ?? rows[index];
      const execution = r?.data?.execution ?? {};
      return {
        orderId,
        found: r?.status === "found",
        settlementStatus: typeof execution.settlementStatus === "string" ? execution.settlementStatus : null,
        matched: execution.matched === true,
        ...executionTotals(execution),
      };
    });
    return privateJson({ results });
  });
}
