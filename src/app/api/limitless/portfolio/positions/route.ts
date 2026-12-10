import { NextRequest, NextResponse } from "next/server";

const LIMITLESS_API = "https://api.limitless.exchange";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * GET /api/limitless/portfolio/positions?account=0x…
 * A wallet's positions from Limitless's public portfolio (GET /portfolio/{account}/positions, no sign-in: owner
 * 2026-12-08, no "Initialize Trading" step to see them). Each market entry also carries the wallet's live
 * orders (orders.liveOrders). A wallet that never used Limitless answers 404 there: an empty portfolio here.
 * (The old cookie-session proxy without `account` is gone: Limitless removed that login in Dec 2025.)
 * @see https://docs.limitless.exchange/api-reference/public-portfolio/positions
 */
export async function GET(request: NextRequest) {
  try {
    const account = request.nextUrl.searchParams.get("account");
    if (!account || !ADDRESS_RE.test(account)) {
      return NextResponse.json({ error: "Invalid wallet address" }, { status: 400 });
    }
    const res = await fetch(`${LIMITLESS_API}/portfolio/${account}/positions`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (res.status === 404) return NextResponse.json({ clob: [], amm: [], group: [] });
    if (!res.ok) {
      return NextResponse.json(
        { error: `Limitless positions returned ${res.status}` },
        { status: res.status >= 500 ? 502 : res.status },
      );
    }
    return NextResponse.json(await res.json());
  } catch (e) {
    console.error("Limitless portfolio/positions error:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to fetch positions" }, { status: 500 });
  }
}
