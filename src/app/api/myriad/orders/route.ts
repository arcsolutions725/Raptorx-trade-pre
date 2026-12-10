import { NextRequest, NextResponse } from "next/server";
import { bearerFromRequest, myriadUpstreamError, myriadUserFetch } from "@/lib/myriad/serverFetch";
import { MYRIAD_ORDER_BOOK_CHAIN_ID } from "@/lib/myriad/orderBookEip712";

/** Server default for Myriad `network_id`; override with MYRIAD_ORDER_NETWORK_ID. */
function defaultMyriadOrdersNetworkId(): number {
  const raw = process.env.MYRIAD_ORDER_NETWORK_ID?.trim();
  if (raw) {
    const n = parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return MYRIAD_ORDER_BOOK_CHAIN_ID;
}

/** Client may send camelCase `networkId` or doc-style `network_id`. */
function networkIdFromRequestBody(o: Record<string, unknown>): number {
  const raw = o.networkId ?? o.network_id;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.trunc(raw);
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = parseInt(raw.trim(), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return defaultMyriadOrdersNetworkId();
}

const TIF = new Set(["GTC", "GTD", "FOK", "FAK", "PO"]);

/**
 * GET /api/myriad/orders?trader=0x...&network_id=56&status=&limit=&page=
 * Proxies Myriad GET /orders. With the user's Myriad session (Authorization: Bearer) Myriad returns that wallet's
 * orders and `trader` is left off (deprecated). Without one, the legacy `?trader=` read (Deprecation: true).
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const bearer = bearerFromRequest(request);
  const trader = sp.get("trader")?.trim();
  if (!bearer && (!trader || !/^0x[0-9a-fA-F]{40}$/.test(trader))) {
    return NextResponse.json({ error: "Missing or invalid trader address" }, { status: 400 });
  }

  const q = new URLSearchParams();
  if (!bearer && trader) q.set("trader", trader);
  q.set("network_id", sp.get("network_id")?.trim() || String(MYRIAD_ORDER_BOOK_CHAIN_ID));
  const status = sp.get("status")?.trim();
  if (status) q.set("status", status);
  const marketId = sp.get("market_id")?.trim();
  if (marketId && /^\d+$/.test(marketId)) q.set("market_id", marketId);
  q.set("limit", sp.get("limit")?.trim() || "100");
  q.set("page", sp.get("page")?.trim() || "1");

  try {
    const res = await myriadUserFetch("GET", "/orders", { bearer, search: q });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad orders", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    return NextResponse.json(JSON.parse(text), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad orders GET failed: ${msg}` }, { status: 502 });
  }
}

/**
 * POST /api/myriad/orders { order, signature, networkId?, time_in_force? }
 * Proxies a signed order to Myriad POST /orders, with the user's Myriad session when the browser sends one.
 * @see https://docs.myriad.markets/builders/myriad-order-book/order-book-api
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Expected JSON object" }, { status: 400 });
  }

  const o = body as Record<string, unknown>;
  const order = o.order;
  const signature = o.signature;
  if (!order || typeof order !== "object" || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130,}$/.test(signature)) {
    return NextResponse.json({ error: "Missing or invalid order / signature" }, { status: 400 });
  }

  const ord = order as Record<string, unknown>;
  const trader = ord.trader;
  const midRaw = ord.marketId;
  if (typeof trader !== "string" || midRaw === undefined || midRaw === null) {
    return NextResponse.json({ error: "Invalid order.trader or order.marketId" }, { status: 400 });
  }

  let marketIdStr: string;
  if (typeof midRaw === "number" && Number.isFinite(midRaw) && midRaw > 0) {
    marketIdStr = String(Math.trunc(midRaw));
  } else if (typeof midRaw === "string") {
    const s = midRaw.trim();
    marketIdStr = /^\d+$/.test(s) ? s : "";
  } else {
    marketIdStr = "";
  }
  if (!marketIdStr) {
    return NextResponse.json(
      { error: "order.marketId must be the on-chain id as a positive decimal string (see Order Book API)" },
      { status: 400 }
    );
  }

  const payload: Record<string, unknown> = {
    order: { ...ord, marketId: marketIdStr },
    signature,
    network_id: networkIdFromRequestBody(o),
  };
  if (typeof o.time_in_force === "string" && TIF.has(o.time_in_force)) payload.time_in_force = o.time_in_force;

  try {
    const res = await myriadUserFetch("POST", "/orders", { bearer: bearerFromRequest(request), body: payload });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(myriadUpstreamError(text, "Myriad orders", res.status), {
        status: res.status >= 500 ? 502 : res.status,
      });
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return NextResponse.json(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Myriad orders proxy failed: ${msg}` }, { status: 502 });
  }
}
