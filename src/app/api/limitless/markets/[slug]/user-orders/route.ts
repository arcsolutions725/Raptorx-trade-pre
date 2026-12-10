/**
 * GET /api/limitless/markets/[slug]/user-orders?address=0x…&statuses=LIVE[,MATCHED,CANCELED,UNMATCHED]&limit=
 *   -> Limitless's bare array of the wallet's orders in this market (newest first; LIVE when no statuses).
 *
 * Partner read for a sub-account: GET /markets/{slug}/user-orders with header x-on-behalf-of: <profileId>
 * (delegated_signing scope). Signed-in user, own wallet only. A wallet without a sub-account has no orders.
 * (The My orders list reads every market's live orders from the public portfolio instead: this endpoint is
 * per market, and Limitless has no cross-market one.)
 */
import { requireUser } from "@/lib/auth/requireUser";
import { privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import {
  findSubAccount,
  isLimitlessTradingConfigured,
  LimitlessApiError,
  limitlessHandle,
  limitlessPartnerFetch,
  notConfigured,
  requireUserWallet,
  upstreamError,
} from "@/lib/limitless/partner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const STATUSES = new Set(["LIVE", "MATCHED", "CANCELED", "UNMATCHED"]);

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-user-orders:${user.id}`, 60, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const { slug } = await params;
    if (!slug || !SLUG.test(slug)) throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid market.");
    const sp = new URL(request.url).searchParams;
    const wallet = await requireUserWallet(privyId, sp.get("address"));
    const profileId = await findSubAccount(wallet);
    if (!profileId) return privateJson([]);

    const query = new URLSearchParams();
    const statuses = (sp.get("statuses") ?? "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s) => STATUSES.has(s));
    for (const s of new Set(statuses)) query.append("statuses", s);
    const limit = Number(sp.get("limit"));
    if (Number.isInteger(limit) && limit >= 1 && limit <= 200) query.set("limit", String(limit));
    const qs = query.toString();

    const res = await limitlessPartnerFetch("GET", `/markets/${encodeURIComponent(slug)}/user-orders${qs ? `?${qs}` : ""}`, {
      headers: { "x-on-behalf-of": String(profileId) },
    });
    if (res.status === 404) return privateJson([]);
    if (!res.ok) throw upstreamError(res, "user orders");
    return privateJson(Array.isArray(res.json) ? res.json : []);
  });
}
