import { NextRequest, NextResponse } from "next/server";
import { fetchUserPositionsV1 } from "@/lib/polymarket/dataApiV2";

/**
 * GET /api/polymarket/positions?user=<Polymarket wallet>
 * The user's open and redeemable positions from Data API v2 (v1 now answers 410), returned in the v1 row
 * shape the app reads (lib/polymarket/dataApiV2.ts).
 */
export async function GET(request: NextRequest) {
  const user = request.nextUrl.searchParams.get("user");
  if (!user || !/^0x[0-9a-fA-F]{40}$/.test(user)) {
    return NextResponse.json({ error: "User address is required" }, { status: 400 });
  }

  try {
    const positions = await fetchUserPositionsV1(user);
    return NextResponse.json(positions, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" },
    });
  } catch (error) {
    console.error("Position fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch positions" }, { status: 502 });
  }
}
