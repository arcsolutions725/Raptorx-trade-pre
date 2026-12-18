/**
 * Referral program: the rules the Referrals page, the account popup and the trade card share.
 *
 * Earnings are NOT live yet (owner, 2026-12-07: "real data, earnings later"). The designer's tiers,
 * fee shares and $10 minimum were example values, so nothing here promises a rate: the pages show the
 * real invite link, the traders who joined with it and their volume, and $0 earnings with "start soon".
 * When the owner gives the real rules, set `earningsLive`, fill `tiers` / `minClaimUsd`, and wire the
 * claim and payout routes (the page already has the places for them).
 */

export interface ReferralTier {
  name: string;
  /** Active referred traders (traded in the last 30 days) needed for this tier. */
  minActive: number;
  /** Share of the fees referred traders pay, in percent. */
  sharePct: number;
  color: string;
}

export const REFERRAL_PROGRAM: {
  earningsLive: boolean;
  tiers: readonly ReferralTier[];
  minClaimUsd: number | null;
} = {
  earningsLive: false,
  tiers: [],
  minClaimUsd: null,
};

/** Invite links keep the existing format (`?referralcode=`), read by sign-up on any page. */
export const REFERRAL_SITE = "https://raptorx.trade";

/** `site`: the address the user is on (staging links stay on staging); the live site by default. */
export function referralLink(code: string, site: string = REFERRAL_SITE): string {
  return `${site.replace(/\/$/, "")}/?referralcode=${encodeURIComponent(code)}`;
}

/** The site a request came to, for links built on the server. */
export function requestSite(request: Request): string {
  try {
    return new URL(request.url).origin;
  } catch {
    return REFERRAL_SITE;
  }
}

/** The site this page is on, for links built in the browser. */
export function currentSite(): string {
  return typeof window === "undefined" ? REFERRAL_SITE : window.location.origin;
}

/** Codes are letters and numbers, stored upper case (generated ones are 6 upper-case characters). */
export const REFERRAL_CODE_RE = /^[A-Za-z0-9]{4,16}$/;

/** The stored form of a code someone typed, or null when it isn't 4–16 letters or numbers. */
export function normalizeReferralCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim();
  return REFERRAL_CODE_RE.test(code) ? code.toUpperCase() : null;
}

export const ACTIVE_WINDOW_DAYS = 30;

export type ReferredStatus = "active" | "new" | "inactive";

/** active: traded in the last 30 days · new: never traded · inactive: traded, but not in 30 days. */
export function referredStatus(lastTradeAt: Date | string | null | undefined, now = Date.now()): ReferredStatus {
  if (!lastTradeAt) return "new";
  const t = new Date(lastTradeAt).getTime();
  if (!Number.isFinite(t)) return "new";
  return now - t <= ACTIVE_WINDOW_DAYS * 86_400_000 ? "active" : "inactive";
}

export const REFERRED_STATUS_LABEL: Record<ReferredStatus, { label: string; tone: "up" | "neutral" }> = {
  active: { label: "Active", tone: "up" },
  new: { label: "Not trading yet", tone: "neutral" },
  inactive: { label: "Inactive 30D+", tone: "neutral" },
};

/** The highest tier reached with this many active traders (null while there are no tiers). */
export function tierFor(active: number, tiers: readonly ReferralTier[] = REFERRAL_PROGRAM.tiers): ReferralTier | null {
  let hit: ReferralTier | null = null;
  for (const t of tiers) if (active >= t.minActive) hit = t;
  return hit;
}
