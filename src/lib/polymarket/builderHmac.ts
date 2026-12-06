import { createHmac } from "node:crypto";

/**
 * Polymarket builder HMAC (server only), same result as @polymarket/client's `buildHmacSignature` (hmac.ts):
 * HMAC-SHA256 keyed with the base64-decoded secret over `${timestamp}${method}${path}${body}`, base64url with
 * padding kept. `timestamp` is in seconds.
 */
export function buildPolymarketBuilderHmac(secret: string, timestamp: number, method: string, path: string, body?: string): string {
  const key = Buffer.from(secret.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  return createHmac("sha256", key)
    .update(`${timestamp}${method}${path}${body ?? ""}`)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
