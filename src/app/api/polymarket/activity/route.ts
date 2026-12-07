/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { POLYMARKET_DATA_API, toV1Trade } from "@/lib/polymarket/dataApiV2";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const market = searchParams.get("market"); // Condition ID
    const eventId = searchParams.get("eventId");
    const limit = parseInt(searchParams.get("limit") || "100");
    const filterType = searchParams.get("filterType") || "CASH"; // CASH or TOKENS
    const filterAmount = searchParams.get("filterAmount"); // Minimum amount filter
    // a wallet's own trades (My orders → History), read without a trading session
    const user = searchParams.get("user");

    // Data API v2 trades (v1 /trades answers 410): `condition` / `event_id` instead of `market` / `eventId`,
    // and no `offset` (v2 rejects it with 400; it pages with a cursor). The feed asks for the first page only.
    const params = new URLSearchParams({
      limit: Math.min(limit, 500).toString(),
    });

    if (market) {
      params.append("condition", market);
    } else if (eventId) {
      params.append("event_id", eventId);
    } else if (user && /^0x[0-9a-fA-F]{40}$/.test(user)) {
      params.append("user", user);
    } else {
      return NextResponse.json(
        { error: "market, eventId or user parameter is required" },
        { status: 400 }
      );
    }

    if (filterType) {
      params.append("filterType", filterType);
    }

    if (filterAmount) {
      params.append("filterAmount", filterAmount);
    }

    const tradesUrl = `${POLYMARKET_DATA_API}/v2/trades?${params.toString()}`;
    

    const response = await fetch(tradesUrl, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Polymarket trades API error response:", {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
        url: tradesUrl,
      });
      throw new Error(`Polymarket trades API returned ${response.status}: ${errorText}`);
    }

    const data = await response.json();


    // v2 wraps rows in `data` (snake_case): converted to the v1 trade fields the feed reads
    const rows: Record<string, unknown>[] = Array.isArray(data?.data) ? data.data : [];
    const trades = rows.map(toV1Trade);

    return NextResponse.json({
      trades: trades,
      total: trades.length,
      hasMore: trades.length === limit,
    }, {
      headers: {
        "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
      },
    });
  } catch (err: any) {
    console.error("Polymarket activity error:", err);
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to fetch Polymarket activity", details: msg },
      { status: 500 }
    );
  }
}

