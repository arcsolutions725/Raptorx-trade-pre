/**
 * GET /api/limitless/trading -> LimitlessTradingStatus { configured, mode }.
 *
 * `configured`: whether the owner has set the Limitless partner token (nothing about the token itself).
 * `mode`: Limitless's public maintenance status for trading (developers/maintenance-mode): normal, post_only,
 * cancel_only or disabled. Public: the trade ticket asks before showing Buy / Sell.
 */
import { NextResponse } from "next/server";
import { tradingModeFromMaintenance, type LimitlessTradingMode, type LimitlessTradingStatus } from "@/lib/limitless/contract";
import { isLimitlessTradingConfigured, LIMITLESS_API } from "@/lib/limitless/partner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function tradingMode(): Promise<LimitlessTradingMode> {
  try {
    const res = await fetch(`${LIMITLESS_API}/maintenance/status?target=trading`, {
      headers: { accept: "application/json" },
      next: { revalidate: 30 },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return "normal";
    return tradingModeFromMaintenance(await res.json());
  } catch {
    return "normal";
  }
}

export async function GET() {
  const body: LimitlessTradingStatus = {
    configured: isLimitlessTradingConfigured(),
    mode: await tradingMode(),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
