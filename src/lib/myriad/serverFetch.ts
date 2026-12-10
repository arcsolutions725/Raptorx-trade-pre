import { myriadSignedKeyHeaders } from "@/lib/myriad/hmac";

export const MYRIAD_DEFAULT_BASE = "https://api-v2.myriadprotocol.com";

export function getMyriadBaseUrl(): string {
  const raw = process.env.MYRIAD_API_BASE_URL?.trim() || MYRIAD_DEFAULT_BASE;
  return raw.replace(/\/+$/, "");
}

/**
 * Our app key on a public request (higher rate limits only; reads work without it).
 * With `MYRIAD_API_SECRET` set the key is HMAC-signed, as Myriad requires since its auth cutover
 * (docs: "Legacy auth sunset"); without it the bare key is sent (accepted with `Deprecation: true`).
 */
function appKeyHeaders(method: string, url: string, rawBody: string): Record<string, string> {
  const key = process.env.MYRIAD_API_KEY?.trim();
  if (!key) return {};
  const secret = process.env.MYRIAD_API_SECRET?.trim();
  if (secret) return myriadSignedKeyHeaders(key, secret, method, url, rawBody);
  return { "x-api-key": key };
}

/** Kept for callers that build their own requests: the bare key, if any. */
export function myriadRequestHeaders(): HeadersInit {
  const key = process.env.MYRIAD_API_KEY?.trim();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) headers["x-api-key"] = key;
  return headers;
}

async function keyedFetch(method: "GET" | "POST", url: string, body?: unknown): Promise<Response> {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const base: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) base["Content-Type"] = "application/json";
  const keyHeaders = appKeyHeaders(method, url, raw);
  const init = (h: Record<string, string>): RequestInit => ({
    method,
    headers: h,
    body: body === undefined ? undefined : raw,
    cache: "no-store",
  });
  const res = await fetch(url, init({ ...base, ...keyHeaders }));
  // A refused key (bare keys after the cutover: 401 SIGNATURE_REQUIRED) must not take the public reads down.
  if (res.status === 401 && keyHeaders["x-api-key"]) {
    return fetch(url, init(base));
  }
  return res;
}

export async function myriadFetchText(path: string, search?: URLSearchParams): Promise<Response> {
  const q = search?.toString();
  const url = q ? `${getMyriadBaseUrl()}${path}?${q}` : `${getMyriadBaseUrl()}${path}`;
  return keyedFetch("GET", url);
}

export async function myriadPostJson(path: string, body: unknown): Promise<Response> {
  return keyedFetch("POST", `${getMyriadBaseUrl()}${path}`, body);
}

/** `Authorization: Bearer <jwt>` from the browser → the token, or null (anything else is ignored). */
export function bearerFromRequest(req: Request): string | null {
  const h = req.headers.get("authorization")?.trim() ?? "";
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{10,4096})$/.exec(h);
  return m ? m[1] : null;
}

/**
 * A request on behalf of one user (order book: GET/POST /orders, DELETE /orders/:hash).
 * With the user's Myriad session token: that token only. Our app key is left off, because a key acts as the
 * wallet that minted it and Myriad refuses orders for any other trader (403 WALLET_MISMATCH).
 * Without a token (sign-in failed): the legacy bare key, which Myriad still accepts with `Deprecation: true`.
 */
export async function myriadUserFetch(
  method: "GET" | "POST" | "DELETE",
  path: string,
  opts: { bearer: string | null; search?: URLSearchParams; body?: unknown },
): Promise<Response> {
  const q = opts.search?.toString();
  const url = q ? `${getMyriadBaseUrl()}${path}?${q}` : `${getMyriadBaseUrl()}${path}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.bearer) {
    headers.Authorization = `Bearer ${opts.bearer}`;
  } else {
    const key = process.env.MYRIAD_API_KEY?.trim();
    if (key) headers["x-api-key"] = key;
  }
  return fetch(url, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
}

/** Myriad's sign-in endpoints (/auth/nonce, /auth/login, /auth/refresh): no app key, no user token. */
export async function myriadAuthFetch(method: "GET" | "POST", pathWithQuery: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${getMyriadBaseUrl()}${pathWithQuery}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
}

/** Upstream error body → `{ error, code }` for our routes (`code` = Myriad's, e.g. NO_WALLET_CONNECTED). */
export function myriadUpstreamError(text: string, label: string, status: number): { error: string; code?: string } {
  let detail = text.slice(0, 500);
  let code: string | undefined;
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (typeof j.error === "string") detail = j.error;
    else if (typeof j.detail === "string") detail = j.detail;
    else if (typeof j.message === "string") detail = j.message;
    if (typeof j.code === "string") code = j.code;
    if (Array.isArray(j.details) && j.details.length > 0) {
      const first = j.details[0] as Record<string, unknown> | undefined;
      if (first && typeof first.message === "string" && !detail.includes(first.message)) {
        detail = `${detail}: ${first.message}`;
      }
    }
  } catch {
    /* plain text */
  }
  return code ? { error: `${label} ${status}: ${detail}`, code } : { error: `${label} ${status}: ${detail}` };
}
