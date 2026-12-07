/**
 * GET -> LiveTradesResponse: the latest confirmed swaps on RaptorX for the live activity pop-ups
 * ("A trader bought $50 of VVV"). Public and anonymous (owner, 2026-12-07: "hide names"): only the side,
 * token, rounded USD value and time leave the server, never the user, wallet, trade id or transaction hash.
 * Real trades only; when nothing was traded recently the list is empty and no pop-up shows.
 */
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import { errorResponse } from "@/lib/http/apiError";
import type { LiveTradesResponse } from "@/lib/contracts/referrals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Only trades from the last 6 hours count as live. */
const WINDOW_MS = 6 * 3_600_000;
/** Dust trades are left out. */
const MIN_USD = 1;

export async function GET(request: Request) {
  try {
    rateLimit(`activity:${clientIp(request)}`, 60, 60_000);
    const rows = await prisma.trade.findMany({
      where: {
        status: "CONFIRMED",
        confirmedAt: { gte: new Date(Date.now() - WINDOW_MS) },
        valueUsd: { gte: MIN_USD },
      },
      orderBy: { confirmedAt: "desc" },
      take: 20,
      select: { id: true, side: true, tokenSymbol: true, tokenAddress: true, valueUsd: true, confirmedAt: true },
    });
    const body: LiveTradesResponse = {
      trades: rows.map((r) => ({
        key: createHash("sha256").update(`rx-live:${r.id}`).digest("base64url").slice(0, 12),
        side: r.side === "SELL" ? "sell" : "buy",
        symbol: r.tokenSymbol.slice(0, 16),
        token: r.tokenAddress,
        usd: Math.round(r.valueUsd ?? 0),
        at: (r.confirmedAt ?? new Date()).toISOString(),
      })),
    };
    return NextResponse.json(body, {
      headers: { "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
