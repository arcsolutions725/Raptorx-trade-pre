import { NextRequest, NextResponse } from "next/server";
import { myriadAuthFetch, myriadUpstreamError } from "@/lib/myriad/serverFetch";

/**
 * POST /api/myriad/auth/login { message, signature }
 * Proxies Myriad POST /auth/login (SIWE) → { accessToken, refreshToken }. The account is created on first use.
 * Tokens go back to the browser only; nothing is stored or logged here.
 * @see https://docs.myriad.markets/builders/myriad-api-reference (Session JWT)
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const message = body?.message;
  const signature = body?.signature;
  if (typeof message !== "string" || message.length < 40 || message.length > 2000) {
    return NextResponse.json({ error: "Missing or invalid sign-in message" }, { status: 400 });
  }
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130,}$/.test(signature) || signature.length > 4000) {
    return NextResponse.json({ error: "Missing or invalid signature" }, { status: 400 });
  }
  try {
    const res = await myriadAuthFetch("POST", "/auth/login", { message, signature });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad sign-in", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    const j = JSON.parse(text) as { accessToken?: unknown; refreshToken?: unknown };
    if (typeof j.accessToken !== "string") {
      return NextResponse.json({ error: "Myriad sign-in: no token returned" }, { status: 502 });
    }
    return NextResponse.json(
      { accessToken: j.accessToken, refreshToken: typeof j.refreshToken === "string" ? j.refreshToken : null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad sign-in unavailable: ${msg}` }, { status: 502 });
  }
}
