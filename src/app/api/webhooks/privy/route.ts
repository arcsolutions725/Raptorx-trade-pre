/**
 * POST: Privy's webhook. Records wallet and login changes (key export, linked
 * and unlinked accounts, MFA...) as security events: type, user and wallet
 * address only. Set PRIVY_WEBHOOK_SECRET to the signing secret shown in the
 * Privy dashboard; closed when it is unset. A repeated delivery is stored once.
 */
import { NextResponse } from "next/server";
import { ApiError, NO_STORE, handle } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import { prisma } from "@/lib/prisma";
import { readWebhookHeaders, toSecurityEvent, verifyWebhook } from "@/lib/privyWebhook";
import { forgetViews } from "@/lib/trading/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A user with many linked accounts is a few tens of KB. */
const MAX_BODY = 256 * 1024;

const refuse = (request: Request): never => {
  rateLimit(`privy-webhook:${clientIp(request)}`, 60, 60_000);
  throw new ApiError(401, "UNAUTHORIZED", "Not allowed.");
};

export async function POST(request: Request) {
  return handle(async () => {
    const secret = process.env.PRIVY_WEBHOOK_SECRET?.trim();
    const headers = readWebhookHeaders((n) => request.headers.get(n));
    if (!secret || !headers || Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return refuse(request);
    const body = await request.text();
    if (body.length > MAX_BODY || !verifyWebhook(secret, headers, body)) return refuse(request);

    let payload: unknown = null;
    try {
      payload = JSON.parse(body);
    } catch {
      throw new ApiError(400, "VALIDATION_FAILED", "The request body must be JSON.");
    }
    const event = toSecurityEvent(payload);
    if (event) {
      const user = event.privyId
        ? await prisma.user.findUnique({ where: { privyId: event.privyId }, select: { id: true } })
        : null;
      // The delivery's id is the row's id, so a repeat changes nothing.
      const { count } = await prisma.securityEvent.createMany({
        data: [
          { id: `privy_${headers.id}`, userId: user?.id ?? null, type: event.type, source: "privy_webhook", address: event.address },
        ],
        skipDuplicates: true,
      });
      if (count) console.info(`[security] ${event.type} by user ${user?.id ?? "unknown"}`);
      if (user && event.walletsChanged) forgetViews(user.id, event.privyId ?? undefined);
    }
    return NextResponse.json({ received: true }, { headers: NO_STORE });
  });
}
