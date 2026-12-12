/**
 * X (Twitter) profile helpers shared by the server sync (POST /api/user/x) and the screens that show it
 * (profile, leaderboard, header avatar). Pure: no network, no database (tested in profile.test.mjs).
 */

/** How often a user's X data (handle, picture, followers) is refreshed: one X API read per user per day at most. */
export const X_SYNC_EVERY_MS = 24 * 60 * 60 * 1000;

/** 5234 -> "5.2K", 1250000 -> "1.3M", 999 -> "999". Null when the count is unknown. */
export function formatFollowers(n: number | null | undefined): string | null {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** "5.2K followers", "1 follower" */
export function followersLabel(n: number | null | undefined): string | null {
  const f = formatFollowers(n);
  return f === null ? null : `${f} ${n === 1 ? "follower" : "followers"}`;
}

/** An X handle without the @: letters, digits and underscores, 1-15 long. */
export function isXHandle(handle: unknown): handle is string {
  return typeof handle === "string" && /^[A-Za-z0-9_]{1,15}$/.test(handle);
}

/**
 * The profile picture at 400x400. Privy and X hand out the 48x48 "_normal" version
 * (https://pbs.twimg.com/profile_images/<id>/<name>_normal.jpg). Only https URLs are kept.
 */
export function xAvatarUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  u.pathname = u.pathname.replace(/_normal(\.[a-z]+)?$/i, "_400x400$1");
  return u.toString();
}

/** The animal names RaptorX gives new accounts ("Lion4821"); also used to tell such a name from a chosen one. */
export const GENERATED_USERNAME_ANIMALS = [
  "Doggy", "Lion", "Tiger", "Bear", "Wolf", "Fox", "Eagle", "Shark", "Panda", "Koala", "Zebra",
  "Giraffe", "Rhino", "Hippo", "Falcon", "Hawk", "Raven", "Phoenix", "Dragon", "Unicorn", "Pegasus", "Griffin",
] as const;

const GENERATED = new RegExp(`^(?:(?:${GENERATED_USERNAME_ANIMALS.join("|")})\\d{1,4}|User\\d{10,})$`);

/** A name RaptorX made up (animal + number, or the "User<time>" fallback), which the X handle may replace. */
export function isGeneratedUsername(username: string): boolean {
  return GENERATED.test(username);
}

/**
 * Whether the browser should ask the server to refresh this user's X data: an X account was linked, changed or
 * removed in Privy since the last sync, or the last sync is a day old.
 */
export function xSyncDue(
  privyXSubject: string | null | undefined,
  user: { xUserId?: string | null; xSyncedAt?: string | Date | null } | null | undefined,
  nowMs: number,
): boolean {
  if (!user) return false;
  const linked = privyXSubject ?? null;
  const stored = user.xUserId ?? null;
  if (linked !== stored) return true;
  if (!linked) return false;
  const last = user.xSyncedAt ? new Date(user.xSyncedAt).getTime() : NaN;
  return !Number.isFinite(last) || nowMs - last >= X_SYNC_EVERY_MS;
}
