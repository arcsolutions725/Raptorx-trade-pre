import { NextRequest, NextResponse } from "next/server";
import {
  DFLOW_DEV_QUOTE_API,
  DFLOW_QUOTE_API_BASE,
  DFLOW_TIMEOUT_MS,
  dflowHeaders,
  isDflowDevHost,
} from "@/lib/kalshi/dflow";

/**
 * GET /api/kalshi/dflow-order-status?signature=...&lastValidBlockHeight=...
 * Proxies to DFlow GET /order-status (hosts and key: lib/kalshi/dflow.ts). With `lastValidBlockHeight`
 * DFlow reports `pending` and `expired`; without it a dropped transaction only ever answers 404.
 * Docs: https://pond.dflow.net/resources/trading-api/order/order-status
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const signature = searchParams.get("signature");
    if (!signature) {
      return NextResponse.json(
        { error: "signature query parameter is required" },
        { status: 400 }
      );
    }

    const queryString = searchParams.toString();
    const ask = (base: string) =>
      fetch(`${base}/order-status?${queryString}`, {
        method: "GET",
        headers: dflowHeaders(base),
        cache: "no-store",
        signal: AbortSignal.timeout(DFLOW_TIMEOUT_MS),
      });

    let response = await ask(DFLOW_QUOTE_API_BASE);
    // the order may have come from the dev host after a refused key (dflow-order): ask it the same way
    if (response.status === 403 && !isDflowDevHost(DFLOW_QUOTE_API_BASE)) {
      response = await ask(DFLOW_DEV_QUOTE_API);
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return NextResponse.json(data, { status: response.status });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("DFlow order-status proxy error:", error);
    const message =
      error instanceof Error
        ? error.message
        : "DFlow order-status request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
