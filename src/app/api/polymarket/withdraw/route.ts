import { NextRequest, NextResponse } from "next/server";
import {
  BASE_CHAIN_ID,
  BASE_USDC_ADDRESS,
  POLYMARKET_BRIDGE_API,
  polymarketBuilderCode,
} from "@/lib/polymarket/config";

/**
 * POST /api/polymarket/withdraw  { address: <Polymarket wallet>, recipient: <Base address> }
 * A one-time bridge address: pUSD sent there from the Polymarket wallet arrives as USDC on Base at `recipient`.
 * Docs: "Do not pre-generate withdrawal addresses. Only generate them when you are ready to execute the
 * withdrawal." (docs.polymarket.com/trading/bridge/withdraw)
 */
export async function POST(request: NextRequest) {
  try {
    const { address, recipient } = (await request.json().catch(() => ({}))) as { address?: string; recipient?: string };
    const isAddr = (a?: string) => !!a && /^0x[a-fA-F0-9]{40}$/.test(a);
    if (!isAddr(address) || !isAddr(recipient)) {
      return NextResponse.json({ error: "Wallet and recipient addresses are required" }, { status: 400 });
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const builderCode = polymarketBuilderCode();
    if (builderCode) headers["X-Builder-Code"] = builderCode;

    const response = await fetch(`${POLYMARKET_BRIDGE_API}/withdraw`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        address,
        toChainId: String(BASE_CHAIN_ID),
        toTokenAddress: BASE_USDC_ADDRESS,
        recipientAddr: recipient,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json().catch(() => ({}))) as { address?: { evm?: string } };
    if (!response.ok || !data?.address?.evm) {
      console.error("Polymarket bridge withdraw error:", response.status, JSON.stringify(data).slice(0, 300));
      return NextResponse.json({ error: "Couldn't start the withdrawal with Polymarket. Try again." }, { status: 502 });
    }
    return NextResponse.json({ bridgeAddress: data.address.evm });
  } catch (error) {
    console.error("Polymarket withdraw route error:", error);
    return NextResponse.json({ error: "Couldn't start the withdrawal with Polymarket. Try again." }, { status: 502 });
  }
}
