import { NextRequest, NextResponse } from "next/server";
import { predictFunFetchWithJwt } from "@/lib/predictfun/predictFunAuthenticatedFetch";
import { predictFunGetJsonWithJwt } from "@/lib/predictfun/predictFunAuthenticatedFetch";
import {
  parsePredictFunApiErrorCode,
  parsePredictFunApiErrorText,
} from "@/lib/predictfun/parsePredictFunApiError";
import { assertPredictFunServerApiKey } from "@/lib/predictfun/serverApiKey";

function readJwt(request: NextRequest): string {
  const auth = request.headers.get("authorization")?.trim() ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return request.nextUrl.searchParams.get("jwt")?.trim() ?? "";
}

/**
 * GET /api/predictfun/orders?first=...&after=...&status=OPEN|FILLED (JWT in Authorization: Bearer)
 * Proxies GET /v1/orders: the signed-in wallet's orders (status defaults to OPEN upstream).
 * @see https://dev.predict.fun/api/orders/get-orders
 */
export async function GET(request: NextRequest) {
  const apiKeyError = assertPredictFunServerApiKey();
  if (apiKeyError) {
    return NextResponse.json({ error: apiKeyError }, { status: 503 });
  }
  const jwt = readJwt(request);
  if (!jwt) {
    return NextResponse.json({ error: "Missing jwt" }, { status: 401 });
  }
  // upstream takes first, after and status only; signer / address were for the client's own filtering
  const params = new URLSearchParams();
  for (const key of ["first", "after", "status"]) {
    const v = request.nextUrl.searchParams.get(key)?.trim();
    if (v) params.set(key, v);
  }
  try {
    const { ok, status, body, text } = await predictFunGetJsonWithJwt(
      "/orders",
      jwt,
      params
    );
    if (!ok) {
      return NextResponse.json(
        {
          error: parsePredictFunApiErrorText(text, `Predict.fun API error (${status})`, status),
          code: parsePredictFunApiErrorCode(text),
          detail: text.slice(0, 800),
        },
        { status: status >= 500 ? 502 : status }
      );
    }
    return NextResponse.json(body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Predict.fun orders failed: ${msg}` }, { status: 502 });
  }
}

/**
 * POST /api/predictfun/orders
 * Body: { jwt, data }
 *
 * Proxies to Predict.fun POST /v1/orders with Authorization header.
 * JWT is user-scoped, so it must be provided by the client.
 */
export async function POST(request: NextRequest) {
  const apiKeyError = assertPredictFunServerApiKey();
  if (apiKeyError) {
    return NextResponse.json({ error: apiKeyError }, { status: 503 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      jwt?: string;
      data?: unknown;
    };

    const jwt = typeof body?.jwt === "string" ? body.jwt.trim() : "";
    if (!jwt) {
      return NextResponse.json({ error: "Missing jwt" }, { status: 401 });
    }
    if (!body?.data || typeof body.data !== "object") {
      return NextResponse.json({ error: "Missing data" }, { status: 400 });
    }

    const res = await predictFunFetchWithJwt("/orders", jwt, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: body.data }),
    });

    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    if (!res.ok) {
      const message = parsePredictFunApiErrorText(
        text,
        `Predict.fun API error (${res.status})`,
        res.status
      );
      return NextResponse.json(
        {
          error: message,
          code: parsePredictFunApiErrorCode(text),
          detail: String(text).slice(0, 1200),
          status: res.status,
        },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }

    return NextResponse.json(json ?? { success: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Predict.fun orders failed: ${msg}` }, { status: 502 });
  }
}

