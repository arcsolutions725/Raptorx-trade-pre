import { NextRequest, NextResponse } from "next/server";
import { resolveMyriadMarketsListNetworkId } from "@/lib/myriad/myriadProtocolNetwork";
import { myriadFetchText } from "@/lib/myriad/serverFetch";

/**
 * GET /api/myriad/markets
 * Proxies Myriad Protocol GET /markets with the server's API key (HMAC-signed when MYRIAD_API_SECRET is set).
 * When `network_id` is omitted, restricts to BNB Smart Chain (default **56**; override with
 * `MYRIAD_MARKETS_NETWORK_ID` if Myriad expects a protocol id such as **2741**).
 * @see https://docs.myriad.markets/builders/myriad-api-reference
 */
export async function GET(request: NextRequest) {
  const incoming = request.nextUrl.searchParams;
  const params = new URLSearchParams(incoming.toString());
  if (!params.has("state")) {
    params.set("state", "open");
  }
  /** Default so listings include AMM + order-book markets (API default is AMM-only). */
  if (!params.has("trading_model")) {
    params.set("trading_model", "all");
  }
  if (!params.has("network_id")) {
    params.set("network_id", resolveMyriadMarketsListNetworkId());
  }

  try {
    const res = await myriadFetchText("/markets", params);

    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 500);
      try {
        const j = JSON.parse(text);
        detail = j.detail || j.message || j.error || detail;
      } catch {
        /* use text */
      }
      return NextResponse.json(
        { error: `Myriad API error (${res.status}): ${detail}` },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON from Myriad API" },
        { status: 502 }
      );
    }

    return NextResponse.json(body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `Myriad proxy failed: ${msg}` },
      { status: 502 }
    );
  }
}
