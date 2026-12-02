/**
 * POST WalletEventRequest -> WalletEventResponse. Records that the user opened
 * Privy's key-export window or finished an import (address only: the schema
 * rejects any other field, so a seed phrase or key can't be sent here).
 */
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import { walletEventRequestSchema, type WalletEventResponse } from "@/lib/contracts/trading";
import { prisma } from "@/lib/prisma";
import { ownsWallet } from "@/lib/trading/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`wallet-events:${user.id}`, 30, 3_600_000);
    const body = parseOrThrow(walletEventRequestSchema, await readJson(request));
    if (!(await ownsWallet(user.id, body.address))) {
      throw new ApiError(403, "FORBIDDEN", "That wallet isn't linked to your account.");
    }
    await prisma.securityEvent.create({
      data: {
        userId: user.id,
        type: body.type,
        source: "app",
        address: body.address,
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      },
    });
    console.info(`[security] ${body.type} by user ${user.id}`);
    const res: WalletEventResponse = { recorded: true };
    return privateJson(res);
  });
}
