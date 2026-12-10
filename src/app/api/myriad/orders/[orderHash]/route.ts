import { NextRequest, NextResponse } from "next/server";
import { bearerFromRequest, myriadUpstreamError, myriadUserFetch } from "@/lib/myriad/serverFetch";
import { MYRIAD_ORDER_BOOK_CHAIN_ID, normalizeMyriadOrderStruct } from "@/lib/myriad/orderBookEip712";

/**
 * DELETE /api/myriad/orders/:orderHash { order, signature, network_id? }
 * Cancels an open order-book order: Myriad DELETE /orders/:orderHash with the original order and an EIP-712
 * signature of it by the trader (ownership proof), plus the user's Myriad session (Authorization: Bearer).
 * @see https://docs.myriad.markets/builders/myriad-api-reference (DELETE /orders/:orderHash)
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ orderHash: string }> }) {
  const { orderHash } = await params;
  if (!/^0x[0-9a-fA-F]{64}$/.test(orderHash ?? "")) {
    return NextResponse.json({ error: "Invalid order hash" }, { status: 400 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const order = normalizeMyriadOrderStruct(body?.order);
  const signature = body?.signature;
  if (!order || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130,}$/.test(signature)) {
    return NextResponse.json({ error: "Missing or invalid order / signature" }, { status: 400 });
  }
  const nidRaw = body.network_id ?? body.networkId;
  const networkId =
    typeof nidRaw === "number" && Number.isInteger(nidRaw) && nidRaw > 0 ? nidRaw : MYRIAD_ORDER_BOOK_CHAIN_ID;

  try {
    const res = await myriadUserFetch("DELETE", `/orders/${orderHash}`, {
      bearer: bearerFromRequest(request),
      body: { order, signature, network_id: networkId },
    });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad cancel", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { orderHash, status: "cancelled" };
    }
    return NextResponse.json(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad cancel failed: ${msg}` }, { status: 502 });
  }
}
