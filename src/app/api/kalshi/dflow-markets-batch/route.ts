import { NextRequest, NextResponse } from "next/server";

import { DFLOW_METADATA_API_BASE, DFLOW_TIMEOUT_MS, dflowHeaders } from "@/lib/kalshi/dflow";

/**
 * POST /api/kalshi/dflow-markets-batch
 * Proxies to DFlow POST /api/v1/markets/batch. Body: { mints: string[] }.
 * Docs: https://pond.dflow.net/build/recipes/prediction-markets/track-positions
 */
export async function POST(request: NextRequest) {
  try {
    const base = DFLOW_METADATA_API_BASE;

    const body = await request.json().catch(() => ({}));
    const mints = Array.isArray(body.mints) ? body.mints : [];
    if (mints.length === 0) {
      return NextResponse.json(
        { error: "Body must include mints (array of outcome mint addresses)" },
        { status: 400 }
      );
    }

    const url = `${base}/api/v1/markets/batch`;
    const response = await fetch(url, {
      method: "POST",
      headers: dflowHeaders(base),
      body: JSON.stringify({ mints }),
      cache: "no-store",
      signal: AbortSignal.timeout(DFLOW_TIMEOUT_MS),
    });

    const data = (await response.json().catch(() => ({}))) as {
      markets?: unknown[];
      error?: string;
    };

    if (!response.ok) {
      return NextResponse.json(
        { error: data?.error ?? `DFlow markets/batch failed: ${response.status}` },
        { status: response.status === 404 ? 404 : 502 }
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("DFlow markets/batch error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to fetch markets batch";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
