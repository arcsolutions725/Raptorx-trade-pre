import { NextRequest, NextResponse } from "next/server";

import { DFLOW_METADATA_API_BASE, DFLOW_TIMEOUT_MS, dflowHeaders } from "@/lib/kalshi/dflow";

/**
 * POST /api/kalshi/dflow-filter-outcome-mints
 * Proxies to DFlow POST /api/v1/filter_outcome_mints. Body: { addresses: string[] }.
 * Docs: https://pond.dflow.net/build/recipes/prediction-markets/track-positions
 */
export async function POST(request: NextRequest) {
  try {
    const base = DFLOW_METADATA_API_BASE;

    const body = await request.json().catch(() => ({}));
    const addresses = Array.isArray(body.addresses) ? body.addresses : [];
    if (addresses.length === 0) {
      return NextResponse.json(
        { error: "Body must include addresses (array of mint addresses)" },
        { status: 400 }
      );
    }

    const url = `${base}/api/v1/filter_outcome_mints`;
    const response = await fetch(url, {
      method: "POST",
      headers: dflowHeaders(base),
      body: JSON.stringify({ addresses }),
      cache: "no-store",
      signal: AbortSignal.timeout(DFLOW_TIMEOUT_MS),
    });

    const data = (await response.json().catch(() => ({}))) as {
      outcomeMints?: string[];
      error?: string;
    };

    if (!response.ok) {
      return NextResponse.json(
        { error: data?.error ?? `DFlow filter_outcome_mints failed: ${response.status}` },
        { status: response.status === 404 ? 404 : 502 }
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("DFlow filter_outcome_mints error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to filter outcome mints";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
