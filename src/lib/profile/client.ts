"use client";

import { getAccessToken } from "@privy-io/react-auth";

/** Calls a profile route as the signed-in user; resolves with the updated user, throws an Error to show. */
async function call<T>(path: string, init: RequestInit): Promise<T> {
  const token = await getAccessToken().catch(() => null);
  if (!token) throw new Error("Sign in again to change your profile.");
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    throw new Error("Couldn't reach RaptorX. Check your connection.");
  }
  const body = (await res.json().catch(() => null)) as { user?: T; error?: string } | null;
  if (!res.ok || !body?.user) throw new Error(body?.error ?? "That didn't save. Try again.");
  return body.user;
}

/** A new username, or the linked X handle ({ useXHandle: true }). */
export function saveUsername<T>(change: { username: string } | { useXHandle: true }): Promise<T> {
  return call<T>("/api/user/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  });
}

export function uploadAvatar<T>(image: Blob): Promise<T> {
  return call<T>("/api/user/avatar", { method: "POST", headers: { "content-type": image.type }, body: image });
}

export function removeAvatar<T>(): Promise<T> {
  return call<T>("/api/user/avatar", { method: "DELETE" });
}
