import { NextRequest, NextResponse } from "next/server";
import { POLYMARKET_BRIDGE_API } from "@/lib/polymarket/config";
import { isBridgeDepositAddress, type BridgeTx } from "@/lib/polymarket/bridgeStatus";

/**
 * GET /api/polymarket/deposit-status?address=<evm>&address=<svm>&address=<btc>
 * The newest bridge transfers into the user's Polymarket deposit addresses (bridge.polymarket.com/status/<address>,
 * public, docs: trading/bridge/status), merged newest first. The Deposit tab polls it to say "on its way".
 */
export async function GET(request: NextRequest) {
  const addresses = [...new Set(request.nextUrl.searchParams.getAll("address").map((a) => a.trim()))];
  if (!addresses.length || addresses.length > 4 || !addresses.every(isBridgeDepositAddress)) {
    return NextResponse.json({ error: "Up to 4 deposit addresses are required" }, { status: 400 });
  }

  const results = await Promise.allSettled(
    addresses.map(async (address) => {
      const res = await fetch(`${POLYMARKET_BRIDGE_API}/status/${encodeURIComponent(address)}?limit=10`, {
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`bridge status ${res.status}`);
      const data = (await res.json()) as { transactions?: BridgeTx[] };
      return Array.isArray(data.transactions) ? data.transactions : [];
    }),
  );
  if (results.every((r) => r.status === "rejected")) {
    return NextResponse.json({ error: "Polymarket's bridge didn't answer. Try again." }, { status: 502 });
  }

  // a transfer not started yet has no time: keep it first
  const transactions = results
    .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
    .sort((a, b) => (b.createdTimeMs ?? Number.MAX_SAFE_INTEGER) - (a.createdTimeMs ?? Number.MAX_SAFE_INTEGER));
  return NextResponse.json({ transactions }, { headers: { "Cache-Control": "no-store" } });
}
