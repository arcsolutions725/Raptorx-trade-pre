import { NextRequest, NextResponse } from "next/server";
import { POLYMARKET_BRIDGE_API, polymarketBuilderCode } from "@/lib/polymarket/config";

/**
 * POST /api/polymarket/deposit  { address: <the user's Polymarket wallet> }
 * Bridge deposit addresses for that wallet (`{ address: { evm, svm, btc, tron } }`). USDC sent from Base (min $2)
 * arrives as pUSD in the wallet. Our builder code goes in `X-Builder-Code` so deposits count for RaptorX.
 * Docs: docs.polymarket.com/trading/bridge/deposit
 */
export async function POST(request: NextRequest) {
  try {
    const { address } = (await request.json().catch(() => ({}))) as { address?: string };
    if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
      return NextResponse.json({ error: "A Polymarket wallet address is required" }, { status: 400 });
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const builderCode = polymarketBuilderCode();
    if (builderCode) headers["X-Builder-Code"] = builderCode;

    const response = await fetch(`${POLYMARKET_BRIDGE_API}/deposit`, {
      method: "POST",
      headers,
      body: JSON.stringify({ address }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Polymarket bridge deposit error:", response.status, JSON.stringify(data).slice(0, 300));
      return NextResponse.json({ error: "Couldn't get a deposit address from Polymarket. Try again." }, { status: 502 });
    }
    return NextResponse.json(data);
  } catch (error) {
    console.error("Polymarket deposit route error:", error);
    return NextResponse.json({ error: "Couldn't get a deposit address from Polymarket. Try again." }, { status: 502 });
  }
}
