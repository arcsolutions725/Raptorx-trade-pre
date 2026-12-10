import { NextRequest, NextResponse } from "next/server";
import { myriadAuthFetch, myriadUpstreamError } from "@/lib/myriad/serverFetch";

/**
 * POST /api/myriad/auth/refresh { refreshToken }
 * Proxies Myriad POST /auth/refresh → new { accessToken, refreshToken } (refresh tokens rotate on use).
 * @see https://docs.myriad.markets/builders/myriad-api-reference (Session JWT)
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const refreshToken = body?.refreshToken;
  if (typeof refreshToken !== "string" || refreshToken.length < 10 || refreshToken.length > 4096) {
    return NextResponse.json({ error: "Missing or invalid refresh token" }, { status: 400 });
  }
  try {
    const res = await myriadAuthFetch("POST", "/auth/refresh", { refreshToken });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad session", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    const j = JSON.parse(text) as { accessToken?: unknown; refreshToken?: unknown };
    if (typeof j.accessToken !== "string") {
      return NextResponse.json({ error: "Myriad session: no token returned" }, { status: 502 });
    }
    return NextResponse.json(
      { accessToken: j.accessToken, refreshToken: typeof j.refreshToken === "string" ? j.refreshToken : null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad session unavailable: ${msg}` }, { status: 502 });
  }
}
