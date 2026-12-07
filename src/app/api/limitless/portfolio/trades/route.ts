import { NextRequest, NextResponse } from "next/server";

const LIMITLESS_API = "https://api.limitless.exchange";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * GET /api/limitless/portfolio/trades?account=0x…&limit=
 * A wallet's history (fills, claims…) from Limitless's public portfolio (GET /portfolio/{account}/history, same
 * shape as the signed-in history, no sign-in: owner 2026-12-08). A wallet that never used Limitless answers
 * 404 there: no trades here.
 * Without `account`: the old signed-in proxy (header X-Limitless-Session).
 * @see https://docs.limitless.exchange/api-reference/public-portfolio/history
 */
export async function GET(request: NextRequest) {
  try {
    const account = request.nextUrl.searchParams.get("account");
    if (account) {
      if (!ADDRESS_RE.test(account)) {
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
    }

    const sessionCookie =
      request.headers.get("X-Limitless-Session") ??
      request.cookies.get("limitless_session")?.value;

    if (!sessionCookie) {
      return NextResponse.json(
        { error: "Limitless session required. Sign in to Limitless first." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const limit = searchParams.get("limit") ?? "50";
    // For trades we proxy Limitless portfolio *history* so we can show fills similar to Polymarket.
    // Use page=1 and client-provided limit.
    const url = `${LIMITLESS_API}/portfolio/history?page=1&limit=${encodeURIComponent(
      limit,
    )}`;
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Cookie: `limitless_session=${sessionCookie}`,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        {
          error: `Limitless portfolio/trades returned ${response.status}: ${errorText}`,
        },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error("Limitless portfolio/trades error:", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch trades" },
      { status: 500 }
    );
  }
}
