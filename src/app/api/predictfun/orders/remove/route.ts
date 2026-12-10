import { NextRequest, NextResponse } from "next/server";
import { predictFunFetchWithJwt } from "@/lib/predictfun/predictFunAuthenticatedFetch";
import {
  parsePredictFunApiErrorCode,
  parsePredictFunApiErrorText,
} from "@/lib/predictfun/parsePredictFunApiError";
import { assertPredictFunServerApiKey } from "@/lib/predictfun/serverApiKey";
import { predictFunRemoveOrdersBody } from "@/lib/predictfun/predictFunOpenOrders";

function readJwt(request: NextRequest): string {
  const auth = request.headers.get("authorization")?.trim() ?? "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

/**
 * POST /api/predictfun/orders/remove — body `{ ids: string[] }`, JWT in Authorization: Bearer.
 * Proxies POST /v1/orders/remove (`{ data: { ids } }`, up to 100): takes the orders off Predict's book right away,
 * no transaction. Returns `{ success, removed, noop, rejected }`.
 * @see https://dev.predict.fun/api/orders/remove-orders
 */
export async function POST(request: NextRequest) {
  const apiKeyError = assertPredictFunServerApiKey();
  if (apiKeyError) {
    return NextResponse.json({ error: apiKeyError }, { status: 503 });
  }
  const jwt = readJwt(request);
  if (!jwt) {
    return NextResponse.json({ error: "Missing jwt" }, { status: 401 });
  }

  let payload: { data: { ids: string[] } };
  try {
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown };
    payload = predictFunRemoveOrdersBody(Array.isArray(body?.ids) ? body.ids : []);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid ids" }, { status: 400 });
  }

  try {
    const res = await predictFunFetchWithJwt("/orders/remove", jwt, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    if (!res.ok) {
      return NextResponse.json(
        {
          error: parsePredictFunApiErrorText(text, `Predict.fun API error (${res.status})`, res.status),
          code: parsePredictFunApiErrorCode(text),
          detail: text.slice(0, 800),
          status: res.status,
        },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return NextResponse.json(json ?? { success: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Predict.fun cancel failed: ${msg}` }, { status: 502 });
  }
}
