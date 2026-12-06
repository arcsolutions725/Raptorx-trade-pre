import { NextRequest, NextResponse } from "next/server";
import {
  DFLOW_DEV_QUOTE_API,
  DFLOW_QUOTE_API_BASE,
  DFLOW_TIMEOUT_MS,
  dflowHeaders,
  isDflowDevHost,
} from "@/lib/kalshi/dflow";

/**
 * GET /api/kalshi/dflow-order
 * Proxies to DFlow GET /order (hosts and key: lib/kalshi/dflow.ts). The response carries the transaction
 * to sign and `lastValidBlockHeight`, which the status check needs to report a dropped order as expired.
 * Docs: https://pond.dflow.net/resources/trading-api/order/order
 */
export async function GET(request: NextRequest) {
  try {
    const base = DFLOW_QUOTE_API_BASE;
    const useProduction = !isDflowDevHost(base);

    const { searchParams } = new URL(request.url);
    const queryString = searchParams.toString();
    if (!queryString) {
      return NextResponse.json(
        { error: "Missing query params: inputMint, outputMint, amount" },
        { status: 400 }
      );
    }

    let response = await fetch(`${base}/order?${queryString}`, {
      method: "GET",
      headers: dflowHeaders(base),
      cache: "no-store",
      signal: AbortSignal.timeout(DFLOW_TIMEOUT_MS),
    });

    let data = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    // Production refused the key (403): try DFlow's test host once, without a key.
    if (response.status === 403 && useProduction) {
      console.warn("[dflow] /order returned 403 on", base, "- check DFLOW_API_KEY; trying the dev host");
      const devResponse = await fetch(`${DFLOW_DEV_QUOTE_API}/order?${queryString}`, {
        method: "GET",
        headers: dflowHeaders(DFLOW_DEV_QUOTE_API),
        cache: "no-store",
        signal: AbortSignal.timeout(DFLOW_TIMEOUT_MS),
      });
      const devData = (await devResponse.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (devResponse.ok) {
        return NextResponse.json(devData);
      }
      response = devResponse;
      data = devData;
    }

    if (!response.ok) {
      if (response.status === 403) {
        const fromDflow =
          (typeof data?.error === "string" && data.error) ||
          (typeof data?.msg === "string" && data.msg);
        return NextResponse.json(
          { error: fromDflow || "Order request denied (403)." },
          { status: 403 },
        );
      }
      return NextResponse.json(data, { status: response.status });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("DFlow order proxy error:", error);
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return NextResponse.json(
      { error: timedOut ? "The order service didn't answer in time. Please try again." : error instanceof Error ? error.message : "DFlow order request failed" },
      { status: timedOut ? 504 : 500 },
    );
  }
}
