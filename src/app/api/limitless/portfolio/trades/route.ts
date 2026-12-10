import { NextRequest, NextResponse } from "next/server";

const LIMITLESS_API = "https://api.limitless.exchange";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * GET /api/limitless/portfolio/trades?account=0x…&limit=
 * A wallet's history (fills, claims…) from Limitless's public portfolio (GET /portfolio/{account}/history, same
 * shape as the signed-in history, no sign-in: owner 2026-12-08). A wallet that never used Limitless answers
 * 404 there: no trades here.
 * (The old cookie-session proxy without `account` is gone: Limitless removed that login in Dec 2025.)
 * @see https://docs.limitless.exchange/api-reference/public-portfolio/history
 */
export async function GET(request: NextRequest) {
  try {
    const account = request.nextUrl.searchParams.get("account");
    if (!account || !ADDRESS_RE.test(account)) {
      return NextResponse.json({ error: "Invalid wallet address" }, { status: 400 });
    }
    const n = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get("limit")) || 50));
    const cursor = request.nextUrl.searchParams.get("cursor");
    const qs = new URLSearchParams({ limit: String(n) });
    if (cursor) qs.set("cursor", cursor);
    const res = await fetch(`${LIMITLESS_API}/portfolio/${account}/history?${qs}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (res.status === 404) return NextResponse.json({ data: [] });
    if (!res.ok) {
      return NextResponse.json(
        { error: `Limitless history returned ${res.status}` },
        { status: res.status >= 500 ? 502 : res.status },
      );
    }
    return NextResponse.json(await res.json());
  } catch (e) {
    console.error("Limitless portfolio/trades error:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to fetch trades" }, { status: 500 });
  }
}
