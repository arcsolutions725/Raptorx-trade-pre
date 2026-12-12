/**
 * X's API, server only: a user's follower count (public_metrics.followers_count), plus their current handle, name
 * and picture. Privy gives us the X account at login but not the follower count, which only X's API has.
 *
 * Needs X_BEARER_TOKEN (the app's Bearer token from the X Developer Console). X bills user reads per lookup
 * (pay-per-use), so callers read each user at most once a day (lib/x/profile X_SYNC_EVERY_MS).
 * Docs: docs.x.com/x-api/users/user-lookup-by-id
 */
if (typeof window !== "undefined") {
  throw new Error("src/lib/x/api.ts is server-only");
}

const X_API = "https://api.x.com/2";

export type XUserData = {
  id: string;
  username: string | null;
  name: string | null;
  avatarUrl: string | null;
  followers: number | null;
};

type XUserResponse = {
  data?: {
    id?: string;
    username?: string;
    name?: string;
    profile_image_url?: string;
    public_metrics?: { followers_count?: number };
  };
  errors?: { title?: string; detail?: string }[];
};

export function xApiConfigured(): boolean {
  return !!process.env.X_BEARER_TOKEN?.trim();
}

async function lookup(path: string): Promise<XUserData | null> {
  const token = process.env.X_BEARER_TOKEN?.trim();
  if (!token) return null;
  const res = await fetch(`${X_API}${path}?user.fields=public_metrics,profile_image_url`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) {
    // 401/403: a wrong token or no API access; 429: out of credits or rate limit. Never logs the token.
    console.warn(`[x] user lookup ${res.status}`);
    return null;
  }
  const json = (await res.json().catch(() => ({}))) as XUserResponse;
  const d = json.data;
  if (!d?.id) return null; // suspended, deleted or not found: X answers 200 with `errors`
  const followers = d.public_metrics?.followers_count;
  return {
    id: d.id,
    username: d.username ?? null,
    name: d.name ?? null,
    avatarUrl: d.profile_image_url ?? null,
    followers: typeof followers === "number" && followers >= 0 ? followers : null,
  };
}

/** The X user by id (Privy's X `subject`), else by handle. Null when X_BEARER_TOKEN is unset or X has no answer. */
export async function fetchXUser(xUserId: string, handle?: string | null): Promise<XUserData | null> {
  try {
    if (/^\d{1,25}$/.test(xUserId)) {
      const byId = await lookup(`/users/${xUserId}`);
      if (byId) return byId;
    }
    if (handle && /^[A-Za-z0-9_]{1,15}$/.test(handle)) return await lookup(`/users/by/username/${handle}`);
    return null;
  } catch (e) {
    console.warn("[x] user lookup failed:", e instanceof Error ? e.message : e);
    return null;
  }
}
