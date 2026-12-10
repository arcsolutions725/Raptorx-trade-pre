import { createHmac } from "node:crypto";

/**
 * Limitless scoped API token request signing (server only: the secret must never reach the browser).
 *
 * Docs (developers/authentication): HMAC-SHA256 keyed with the base64-decoded token secret over
 *   `${ISO-8601 timestamp}\n${METHOD}\n${path with query string}\n${body}`
 * (body "" for GET), base64-encoded, sent as `lmts-api-key` / `lmts-timestamp` / `lmts-signature`.
 * The timestamp must be within 30 s of Limitless's clock.
 */

export type LimitlessHmacHeaders = {
  "lmts-api-key": string;
  "lmts-timestamp": string;
  "lmts-signature": string;
};

/** The exact string Limitless signs. `path` is the full path plus query string, e.g. "/orders/cancel?onBehalfOf=42". */
export function limitlessCanonicalMessage(timestamp: string, method: string, path: string, body = ""): string {
  return `${timestamp}\n${method.toUpperCase()}\n${path}\n${body}`;
}

/** base64(HMAC-SHA256(base64decode(secret), message)). */
export function limitlessHmacSignature(secretBase64: string, message: string): string {
  return createHmac("sha256", Buffer.from(secretBase64, "base64")).update(message, "utf8").digest("base64");
}

/** The three auth headers for one request. Never log the result. */
export function limitlessHmacHeaders(opts: {
  tokenId: string;
  secret: string;
  method: string;
  path: string;
  body?: string;
  /** For tests; defaults to now. */
  timestamp?: string;
}): LimitlessHmacHeaders {
  const timestamp = opts.timestamp ?? new Date().toISOString();
  return {
    "lmts-api-key": opts.tokenId,
    "lmts-timestamp": timestamp,
    "lmts-signature": limitlessHmacSignature(
      opts.secret,
      limitlessCanonicalMessage(timestamp, opts.method, opts.path, opts.body ?? ""),
    ),
  };
}
