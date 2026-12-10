import { NextRequest, NextResponse } from "next/server";
import { predictFunGetJsonWithJwt } from "@/lib/predictfun/predictFunAuthenticatedFetch";
import {
  parsePredictFunApiErrorCode,
  parsePredictFunApiErrorText,
} from "@/lib/predictfun/parsePredictFunApiError";
import { assertPredictFunServerApiKey } from "@/lib/predictfun/serverApiKey";

/**
 * GET /api/predictfun/orders/{hash} — JWT in Authorization: Bearer.
 * Proxies GET /v1/orders/{hash}: one of the wallet's orders with its `status` and `amountFilled`
 * (used right after a market order to tell "filled" from "didn't fill").
 * @see https://dev.predict.fun/api/orders/get-order-by-hash
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ hash: string }> }
) {
  const apiKeyError = assertPredictFunServerApiKey();
  if (apiKeyError) {
    return NextResponse.json({ error: apiKeyError }, { status: 503 });
  }
  const auth = request.headers.get("authorization")?.trim() ?? "";
  const jwt = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!jwt) {
    return NextResponse.json({ error: "Missing jwt" }, { status: 401 });
  }
  const { hash } = await params;
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash ?? ""))) {
    return NextResponse.json({ error: "Invalid order hash" }, { status: 400 });
  }
  try {
    const { ok, status, body, text } = await predictFunGetJsonWithJwt(`/orders/${hash}`, jwt);
    if (!ok) {
      return NextResponse.json(
        {
          error: parsePredictFunApiErrorText(text, `Predict.fun API error (${status})`, status),
          code: parsePredictFunApiErrorCode(text),
          detail: text.slice(0, 500),
        },
        { status: status >= 500 ? 502 : status }
      );
    }
    return NextResponse.json(body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Predict.fun order failed: ${msg}` }, { status: 502 });
  }
}
