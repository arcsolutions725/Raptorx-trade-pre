/**
 * Referrals API (signed in, Privy access token as "Authorization: Bearer").
 *   GET  /api/referrals       -> ReferralsSummary
 *   POST /api/referrals/code  { code } -> { code, link }   (the old code keeps working)
 *
 * Live activity (public, anonymous):
 *   GET  /api/activity/trades -> LiveTradesResponse
 */
import type { ReferredStatus } from "@/lib/referrals/program";

export const REFERRALS_API = {
  summary: "/api/referrals",
  code: "/api/referrals/code",
} as const;

export const ACTIVITY_API = {
  trades: "/api/activity/trades",
} as const;

export interface ReferredTrader {
  /** The trader's RaptorX username (generated animal names unless they changed it). */
  username: string;
  joinedAt: string;
  status: ReferredStatus;
  /** Confirmed Exchange swaps in the last 30 days, in USD. */
  volume30dUsd: number;
  /** Trading fees they paid in the last 30 days, in USD. */
  fees30dUsd: number;
  /** What the referrer earned from this trader (0 until earnings go live). */
  earnedUsd: number;
}

export interface ReferralPayout {
  id: string;
  createdAt: string;
  amountUsd: number;
  toAddress: string;
  txHash: string | null;
  status: "processing" | "paid";
}

export interface ReferralsSummary {
  code: string | null;
  link: string | null;
  /** Signed up with the link. */
  invited: number;
  /** Referred traders with a confirmed swap in the last 30 days. */
  activeTraders: number;
  volume30dUsd: number;
  fees30dUsd: number;
  earnings: {
    /** false: the program's earnings haven't started; every amount below is 0. */
    live: boolean;
    claimableUsd: number;
    earnedUsd: number;
    paidUsd: number;
    minClaimUsd: number | null;
    /** Daily earnings, oldest first (empty until earnings go live). */
    daily: { day: string; usd: number }[];
  };
  /** Newest first, up to 200. */
  traders: ReferredTrader[];
  payouts: ReferralPayout[];
}

export interface UpdateReferralCodeResponse {
  code: string;
  link: string;
}

/** One confirmed swap on RaptorX, with nothing about who made it. */
export interface LiveTrade {
  /** Stable key for this trade (not its id or hash). */
  key: string;
  side: "buy" | "sell";
  symbol: string;
  /** The token's contract address on Base (links to the Exchange). */
  token: string;
  /** Rounded to whole dollars. */
  usd: number;
  at: string;
}

export interface LiveTradesResponse {
  trades: LiveTrade[];
}
