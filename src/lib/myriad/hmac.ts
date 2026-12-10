import { createHmac } from "node:crypto";

/**
 * Myriad API key + secret signing (server only).
 * Docs (builders/myriad-api-reference, "API key + secret (HMAC)"):
 * `x-api-signature = hex(HMAC-SHA256(secret, "<timestamp>.<METHOD>.<path+query>.<rawBody>"))`,
 * timestamp in unix seconds (must be within ±30 s of Myriad's clock), path with its query string,
 * rawBody exactly as sent ("" for a GET).
 */
export function myriadHmacSignature(
  secret: string,
  timestamp: string | number,
  method: string,
  pathWithQuery: string,
  rawBody = "",
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${method.toUpperCase()}.${pathWithQuery}.${rawBody}`)
    .digest("hex");
}

/** The three headers of a signed keyed request to `url`. */
export function myriadSignedKeyHeaders(
  key: string,
  secret: string,
  method: string,
  url: string,
  rawBody = "",
  nowMs: number = Date.now(),
): Record<string, string> {
  const u = new URL(url);
  const ts = String(Math.floor(nowMs / 1000));
  return {
    "x-api-key": key,
    "x-api-timestamp": ts,
    "x-api-signature": myriadHmacSignature(secret, ts, method, `${u.pathname}${u.search}`, rawBody),
  };
}
