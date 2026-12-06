/**
 * POST /api/polymarket/sign  { method, path, body? } -> the four POLY_BUILDER_* headers.
 *
 * Remote builder signing for Polymarket's SDK (`remoteBuilderSigning`, @polymarket/client): the browser asks
 * here before each relayer request (deposit-wallet deployment, approvals, transfers, redeems) so our builder
 * secret never leaves the server. Recipe (SDK hmac.ts): HMAC-SHA256 with the base64-decoded secret over
 * `${timestamp}${method}${path}${body}`, base64url-encoded with padding, timestamp in SECONDS.
 *
 * The old route used milliseconds, refused requests without a body (the SDK sends none for GETs) and signed
 * for anyone: it now needs a signed-in RaptorX user and is rate-limited.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { buildPolymarketBuilderHmac } from "@/lib/polymarket/builderHmac";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`polymarket-sign:${user.id}`, 120, 60_000);

    const key = process.env.POLYMARKET_API_KEY?.trim();
    const secret = process.env.POLYMARKET_API_SECRET?.trim();
    const passphrase = process.env.POLYMARKET_API_PASSPHRASE?.trim();
    if (!key || !secret || !passphrase) {
      throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Polymarket trading isn't set up yet (builder keys missing).");
    }

    const input = (await readJson(request)) as { method?: unknown; path?: unknown; body?: unknown };
    const method = typeof input.method === "string" ? input.method.toUpperCase() : "";
    const path = typeof input.path === "string" ? input.path : "";
    if (!METHODS.has(method) || !path.startsWith("/") || path.length > 2048) {
      throw new ApiError(400, "VALIDATION_FAILED", "Invalid signing request.");
    }
    if (input.body !== undefined && typeof input.body !== "string") {
      throw new ApiError(400, "VALIDATION_FAILED", "Invalid signing request.");
    }

    const timestamp = Math.floor(Date.now() / 1000);
    return privateJson({
      POLY_BUILDER_API_KEY: key,
      POLY_BUILDER_PASSPHRASE: passphrase,
      POLY_BUILDER_SIGNATURE: buildPolymarketBuilderHmac(secret, timestamp, method, path, input.body as string | undefined),
      POLY_BUILDER_TIMESTAMP: `${timestamp}`,
    });
  });
}
