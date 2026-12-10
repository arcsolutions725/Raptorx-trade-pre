import { NextRequest, NextResponse } from "next/server";
import { myriadAuthFetch, myriadUpstreamError } from "@/lib/myriad/serverFetch";

/**
 * GET /api/myriad/auth/nonce?address=0x…
 * Proxies Myriad GET /auth/nonce → { nonce, message } (the Sign-In with Ethereum text the wallet signs).
 * @see https://docs.myriad.markets/builders/myriad-api-reference (Session JWT)
 */
export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    return NextResponse.json({ error: "Missing or invalid wallet address" }, { status: 400 });
  }
  try {
    const res = await myriadAuthFetch("GET", `/auth/nonce?address=${encodeURIComponent(address)}`);
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad sign-in", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    const j = JSON.parse(text) as { nonce?: unknown; message?: unknown };
    if (typeof j.message !== "string") {
      return NextResponse.json({ error: "Myriad sign-in: no message returned" }, { status: 502 });
    }
    return NextResponse.json({ nonce: j.nonce, message: j.message }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad sign-in unavailable: ${msg}` }, { status: 502 });
  }
}
