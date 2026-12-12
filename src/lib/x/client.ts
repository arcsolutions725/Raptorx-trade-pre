"use client";

import { getAccessToken, getIdentityToken } from "@privy-io/react-auth";

/**
 * Asks the server to copy the signed-in user's X account from Privy into their RaptorX account
 * (POST /api/user/x) and returns the updated user, or null when it couldn't. Call it when xSyncDue says so.
 */
export async function syncXProfile<T>(): Promise<T | null> {
  const token = await getAccessToken().catch(() => null);
  if (!token) return null;
  // the identity token lets the server read the X account without a Privy API call (when enabled in Privy)
  const idToken = await getIdentityToken().catch(() => null);
  try {
    const res = await fetch("/api/user/x", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...(idToken ? { "x-privy-id-token": idToken } : {}) },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return ((await res.json()) as { user?: T }).user ?? null;
  } catch {
    return null;
  }
}
