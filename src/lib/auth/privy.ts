/**
 * The server-side Privy client (app id + app secret). Server only: the secret
 * must never reach a browser, a log line or an API response.
 */
import { PrivyClient } from "@privy-io/server-auth";
import { ApiError } from "@/lib/http/apiError";

if (typeof window !== "undefined") {
  throw new Error("src/lib/auth/privy.ts is server-only");
}

let client: PrivyClient | null = null;

export function getPrivyClient(): PrivyClient {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  const appSecret = process.env.PRIVY_APP_SECRET;
  if (!appId || !appSecret) {
    console.error("[auth] NEXT_PUBLIC_PRIVY_APP_ID or PRIVY_APP_SECRET is not set");
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Sign-in is temporarily unavailable.");
  }
  client ??= new PrivyClient(appId, appSecret);
  return client;
}
