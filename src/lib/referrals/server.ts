import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/apiError";
import type { ReferralsSummary, ReferredTrader } from "@/lib/contracts/referrals";
import {
  ACTIVE_WINDOW_DAYS,
  REFERRAL_PROGRAM,
  normalizeReferralCode,
  referralLink,
  referredStatus,
} from "./program";

/**
 * The user a referral code belongs to: their current code (exactly as typed, then upper case, the stored
 * form) or one they had before changing it. null when nobody has it.
 */
export async function findReferrerByCode<S extends Prisma.UserSelect>(
  input: string,
  select: S,
): Promise<Prisma.UserGetPayload<{ select: S }> | null> {
  const typed = input.trim();
  if (!typed) return null;
  const exact = await prisma.user.findUnique({ where: { referralCode: typed }, select });
  if (exact) return exact;
  const code = normalizeReferralCode(typed);
  if (!code) return null;
  if (code !== typed) {
    const upper = await prisma.user.findUnique({ where: { referralCode: code }, select });
    if (upper) return upper;
  }
  const alias = await prisma.referralCodeAlias.findUnique({ where: { code }, select: { userId: true } });
  return alias ? prisma.user.findUnique({ where: { id: alias.userId }, select }) : null;
}

const TRADERS_SHOWN = 200;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Everything the Referrals page shows, from the users who signed up with this user's link and their swaps. */
export async function referralsSummary(
  user: { id: string; referralCode: string | null },
  site?: string,
): Promise<ReferralsSummary> {
  const since = new Date(Date.now() - ACTIVE_WINDOW_DAYS * 86_400_000);
  const referred = { referredBy: user.id };

  const [invited, referredUsers, last30, lastTrade] = await Promise.all([
    prisma.user.count({ where: referred }),
    prisma.user.findMany({
      where: referred,
      select: { id: true, username: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: TRADERS_SHOWN,
    }),
    // confirmed swaps in the last 30 days, per referred user (all of them, not just the ones listed)
    prisma.trade.groupBy({
      by: ["userId"],
      where: { status: "CONFIRMED", createdAt: { gte: since }, user: referred },
      _sum: { valueUsd: true, feeUsd: true },
    }),
    prisma.trade.groupBy({
      by: ["userId"],
      where: { status: "CONFIRMED", user: referred },
      _max: { createdAt: true },
    }),
  ]);

  const recent = new Map(last30.map((r) => [r.userId, r._sum]));
  const lastAt = new Map(lastTrade.map((r) => [r.userId, r._max.createdAt]));
  const now = Date.now();

  const traders: ReferredTrader[] = referredUsers.map((u) => {
    const sums = recent.get(u.id);
    return {
      username: u.username,
      joinedAt: u.createdAt.toISOString(),
      status: referredStatus(lastAt.get(u.id), now),
      volume30dUsd: round2(sums?.valueUsd ?? 0),
      fees30dUsd: round2(sums?.feeUsd ?? 0),
      earnedUsd: 0,
    };
  });

  const volume30dUsd = round2(last30.reduce((a, r) => a + (r._sum.valueUsd ?? 0), 0));
  const fees30dUsd = round2(last30.reduce((a, r) => a + (r._sum.feeUsd ?? 0), 0));

  return {
    code: user.referralCode,
    link: user.referralCode ? referralLink(user.referralCode, site) : null,
    invited,
    activeTraders: last30.length,
    volume30dUsd,
    fees30dUsd,
    earnings: {
      live: REFERRAL_PROGRAM.earningsLive,
      claimableUsd: 0,
      earnedUsd: 0,
      paidUsd: 0,
      minClaimUsd: REFERRAL_PROGRAM.minClaimUsd,
      daily: [],
    },
    traders,
    payouts: [],
  };
}

/**
 * Changes the user's referral code. Their old code is kept (ReferralCodeAlias) so links already shared keep
 * working; taking back one of their own old codes is allowed, anyone else's current or old code is not.
 */
export async function changeReferralCode(
  user: { id: string; referralCode: string | null },
  input: unknown,
): Promise<string> {
  const code = normalizeReferralCode(input);
  if (!code) {
    throw new ApiError(400, "VALIDATION_FAILED", "Use 4–16 letters or numbers, no spaces.", {
      code: "Use 4–16 letters or numbers, no spaces.",
    });
  }
  if (code === user.referralCode) return code;

  const taken = () =>
    new ApiError(409, "VALIDATION_FAILED", "That code is taken. Try another one.", { code: "That code is taken." });

  const [owner, alias] = await Promise.all([
    prisma.user.findUnique({ where: { referralCode: code }, select: { id: true } }),
    prisma.referralCodeAlias.findUnique({ where: { code }, select: { userId: true } }),
  ]);
  if ((owner && owner.id !== user.id) || (alias && alias.userId !== user.id)) throw taken();

  try {
    await prisma.$transaction(async (tx) => {
      if (alias) await tx.referralCodeAlias.delete({ where: { code } });
      if (user.referralCode) {
        await tx.referralCodeAlias.upsert({
          where: { code: user.referralCode },
          create: { code: user.referralCode, userId: user.id },
          update: {},
        });
      }
      await tx.user.update({ where: { id: user.id }, data: { referralCode: code } });
    });
  } catch (err) {
    // someone took it between the check and the write
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw taken();
    throw err;
  }
  return code;
}
