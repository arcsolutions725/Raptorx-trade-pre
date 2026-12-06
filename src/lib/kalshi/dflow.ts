/**
 * DFlow hosts and API key for Kalshi markets on Solana (server only).
 *
 * Production hosts need the key as `x-api-key` on every request; the dev trade host is DFlow's
 * rate-limited test endpoint and takes no key (https://pond.dflow.net/get-started/endpoints).
 * The key used to be sent only to `b.quote-api…`, so the documented production host
 * (`quote-api.dflow.net`) got no key and answered 403. The dev metadata host
 * (`dev-prediction-markets-api.dflow.net`) no longer exists, so there is no metadata fallback.
 */

export const DFLOW_DEV_QUOTE_API = "https://dev-quote-api.dflow.net";

/** Trading API (order, order-status): the production host when we have a key, else the dev host. */
export const DFLOW_QUOTE_API_BASE =
  process.env.DFLOW_QUOTE_API_BASE?.trim() ||
  (process.env.DFLOW_API_KEY ? "https://quote-api.dflow.net" : DFLOW_DEV_QUOTE_API);

/** Prediction-market metadata API (markets, mints). Always needs the key. */
export const DFLOW_METADATA_API_BASE =
  process.env.DFLOW_METADATA_API_BASE?.trim() || "https://b.prediction-markets-api.dflow.net";

/** A DFlow test host (no key). */
export const isDflowDevHost = (base: string) => /\/\/dev-/.test(base);

/** Request headers for a DFlow host: the key goes to every production host. */
export function dflowHeaders(base: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = process.env.DFLOW_API_KEY?.trim();
  if (key && !isDflowDevHost(base)) headers["x-api-key"] = key;
  return headers;
}

/** How long one DFlow request may take before the route gives up (the order button must not hang). */
export const DFLOW_TIMEOUT_MS = 15_000;
