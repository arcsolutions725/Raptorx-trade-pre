import { NextRequest, NextResponse } from "next/server";

const LIMITLESS_API = "https://api.limitless.exchange";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * GET /api/limitless/portfolio/positions?account=0x…
 * A wallet's positions from Limitless's public portfolio (GET /portfolio/{account}/positions, same shape as the
 * signed-in one, no sign-in: owner 2026-12-08, no "Initialize Trading" step to see them). A wallet that never
 * used Limitless answers 404 there: an empty portfolio here.
 * Without `account`: the old signed-in proxy (GET /portfolio/positions, header X-Limitless-Session).
 * @see https://docs.limitless.exchange/api-reference/public-portfolio/positions
 */
export async function GET(request: NextRequest) {
  try {
    const account = request.nextUrl.searchParams.get("account");
    if (account) {
      if (!ADDRESS_RE.test(account)) {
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

    const url = `${LIMITLESS_API}/portfolio/positions`;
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
          error: `Limitless portfolio/positions returned ${response.status}: ${errorText}`,
        },
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (e) {
    console.error("Limitless portfolio/positions error:", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to fetch positions" },
      { status: 500 }
    );
  }
}
