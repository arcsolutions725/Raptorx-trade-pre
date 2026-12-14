/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { findReferrerByCode } from "@/lib/referrals/server";
import { isAdminEmail } from "@/lib/auth/isAdmin";
import { GENERATED_USERNAME_ANIMALS } from "@/lib/x/profile";
import { Prisma } from "@prisma/client";

/* ----------------------------- Helpers ----------------------------- */

/** A unique-constraint error from Prisma (P2002). */
function isUniqueClash(err: unknown): boolean {
  return (err as Prisma.PrismaClientKnownRequestError)?.code === "P2002";
}

/** Which unique field clashed: Prisma gives field names (["email"]) or the index name ("users_email_key"). */
function uniqueTarget(err: unknown): string {
  const t = (err as Prisma.PrismaClientKnownRequestError)?.meta?.target;
  return Array.isArray(t) ? t.join(",") : typeof t === "string" ? t : "";
}

function generateUsername(): string {
  // shared with lib/x/profile isGeneratedUsername: logging in with X swaps such a name for the X handle
  const animals = GENERATED_USERNAME_ANIMALS;
  const a = animals[Math.floor(Math.random() * animals.length)];
  const n = Math.floor(Math.random() * 9999) + 1;
  return `${a}${n}`;
}

async function generateUniqueUsername(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const candidate = generateUsername();
    const exists = await prisma.user.findUnique({
      where: { username: candidate },
    });
    if (!exists) return candidate;
  }
  return `User${Date.now()}`;
}

async function generateUniqueReferralCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    // not anyone's current code, nor an old one that still works (Referrals page "Edit code")
    const exists = await findReferrerByCode(code, { id: true });
    if (!exists) return code;
  }
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

/**
 * Atomically attach referrer ONCE and award bonuses ONCE.
 * Returns true if we won and awarded, false if already attached/invalid.
 */
async function attachReferralOnce(
  newUserId: string,
  newUserAuthId: string,
  referralCode: string
): Promise<boolean> {
  const REFERRER_BONUS = 150;
  const EXTRA_SIGNUP_POINTS = 50; // 50 → 100

  // Look up referrer outside tx (keeps tx tiny)
  // current code (any case) or one the referrer had before changing it
  const referrer = await findReferrerByCode(referralCode, { id: true, privyId: true, phantomId: true });
  if (!referrer) {
    console.log(`attachReferralOnce: Referrer not found for code ${referralCode}`);
    return false;
  }
  // Self-referral guard - check both auth IDs
  if (referrer.privyId === newUserAuthId || referrer.phantomId === newUserAuthId) {
    console.log(`attachReferralOnce: Self-referral detected for user ${newUserId}`);
    return false;
  }

  try {
    const awarded = await prisma.$transaction(
      async (tx) => {
        // Guard: only set referredBy if still null
        const setRef = await tx.user.updateMany({
          where: { id: newUserId, referredBy: null },
          data: { referredBy: referrer.id },
        });

        if (setRef.count !== 1) {
          console.log(`attachReferralOnce: Failed to set referredBy for user ${newUserId} (already set or user not found)`);
          return false;
        }

        // Award points to referrer
        await tx.user.update({
          where: { id: referrer.id },
          data: { points: { increment: REFERRER_BONUS } },
        });

        // Award points to new user
        await tx.user.update({
          where: { id: newUserId },
          data: { points: { increment: EXTRA_SIGNUP_POINTS } },
        });

        console.log(`attachReferralOnce: Successfully awarded ${REFERRER_BONUS} points to referrer ${referrer.id} and ${EXTRA_SIGNUP_POINTS} points to new user ${newUserId}`);
        return true;
      },
      { timeout: 10_000, maxWait: 5_000, isolationLevel: "Serializable" }
    );
    return awarded;
  } catch (err) {
    console.error("attachReferralOnce() tx error:", err);
    return false;
  }
}

/* ------------------------------ POST ------------------------------ */

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const privyId: string | undefined = body?.privyId;
    const phantomId: string | undefined = body?.phantomId;

    const solanaWallet: string | undefined =
      typeof body?.solanaWallet === "string" && body.solanaWallet.trim() !== ""
        ? body.solanaWallet.trim()
        : undefined;
    const ethereumWallet: string | undefined =
      typeof body?.ethereumWallet === "string" &&
      body.ethereumWallet.trim() !== ""
        ? body.ethereumWallet.trim()
        : undefined;

    // Normalize email ONCE (treat "" as null)
    const normalizedEmail: string | null =
      typeof body?.email === "string" && body.email.trim() !== ""
        ? body.email.trim()
        : null;

    // Normalize referral code once
    const referralCode: string | undefined =
      typeof body?.referralCode === "string" && body.referralCode.trim() !== ""
        ? body.referralCode.trim()
        : undefined;

    // Require at least one auth ID
    if (!privyId && !phantomId) {
      return NextResponse.json(
        { error: "privyId or phantomId is required" },
        { status: 400 }
      );
    }

    // Use the appropriate ID for lookup
    const authId = privyId || phantomId!;
    const authField = privyId ? "privyId" : "phantomId";

    // Fast path: user exists - check both auth methods
    let existing = privyId
      ? await prisma.user.findUnique({ where: { privyId } })
      : await prisma.user.findUnique({ where: { phantomId: phantomId! } });
    
    if (existing) {
      // If referral provided and not yet set, try to attach exactly once
      if (referralCode && !existing.referredBy) {
        await attachReferralOnce(existing.id, authId, referralCode);
        existing = privyId
          ? await prisma.user.findUnique({ where: { privyId } })
          : await prisma.user.findUnique({ where: { phantomId: phantomId! } });
        if (!existing) {
          return NextResponse.json(
            { error: "User disappeared after update" },
            { status: 500 }
          );
        }
      }

      // Update daily counters; set email if newly provided or changed
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const isNewDay =
        !existing.lastLoginDate || existing.lastLoginDate < today;

      const needsEmailUpdate =
        normalizedEmail !== null && normalizedEmail !== existing.email;

      const needsSolanaUpdate =
        solanaWallet && solanaWallet !== existing.solanaWallet;
      const needsEthereumUpdate =
        ethereumWallet && ethereumWallet !== existing.ethereumWallet;

      if (needsEmailUpdate) {
        console.log(
          `Updating email for privyId=${privyId} → ${normalizedEmail}`
        );
      }

      const where = privyId ? { privyId } : { phantomId: phantomId! };
      const loginData = {
        lastLoginDate: new Date(),
        ...(isNewDay && { reportsToday: 0, queriesToday: 0 }),
        ...(needsSolanaUpdate ? { solanaWallet } : {}),
        ...(needsEthereumUpdate ? { ethereumWallet } : {}),
      };
      let updated;
      try {
        updated = await prisma.user.update({
          where,
          data: { ...loginData, ...(needsEmailUpdate ? { email: normalizedEmail } : {}) },
        });
      } catch (err: any) {
        if (!isUniqueClash(err) || !needsEmailUpdate) throw err;
        // The email is already on another RaptorX account (the same email through another login method or
        // another Privy app). Refusing used to block the whole login ("User data not available"): log in
        // without copying the email instead.
        console.warn(`[user] email already on another account; not copied to user ${existing.id}`);
        updated = await prisma.user.update({ where, data: loginData });
      }

      const isAdmin = isAdminEmail(updated.email);
      return NextResponse.json({
        user: updated,
        isNewUser: false,
        isAdmin,
        message: "Welcome back!",
      });
    }

    // Create new user (idempotent; recover on P2002)
    let username = await generateUniqueUsername();
    let userReferralCode = await generateUniqueReferralCode();
    let createEmail = normalizedEmail; // written on create (null if not provided)
    const BASE_SIGNUP_POINTS = 50;

    for (let attempt = 0; attempt < 3 && !existing; attempt++) {
      try {
        existing = await prisma.user.create({
          data: {
            ...(privyId ? { privyId } : { phantomId: phantomId! }),
            username,
            email: createEmail,
            points: BASE_SIGNUP_POINTS,
            referralCode: userReferralCode,
            lastLoginDate: new Date(),
            ...(solanaWallet ? { solanaWallet } : {}),
            ...(ethereumWallet ? { ethereumWallet } : {}),
          },
        });
      } catch (err) {
        if (!isUniqueClash(err)) {
          console.error("Error creating user:", err);
          throw err;
        }
        // another request created this user at the same moment
        existing = privyId
          ? await prisma.user.findUnique({ where: { privyId } })
          : await prisma.user.findUnique({ where: { phantomId: phantomId! } });
        if (existing) break;
        const target = uniqueTarget(err);
        if (createEmail && (/email/i.test(target) || !target)) {
          // the email belongs to another RaptorX account (another login method or Privy app): the new
          // account is made without it rather than failing the login
          console.warn("[user] email already on another account; new account made without it");
          createEmail = null;
        } else {
          console.warn(`[user] new account clashed on "${target}"; trying a new username and referral code`);
          username = await generateUniqueUsername();
          userReferralCode = await generateUniqueReferralCode();
        }
      }
    }

    if (!existing) {
      return NextResponse.json(
        { error: "Failed to create or load user after concurrency race" },
        { status: 500 }
      );
    }

    // Try to attach referral ONCE (if provided and valid)
    let message = "New user created with 50 points!";
    if (referralCode) {
      const awarded = await attachReferralOnce(
        existing.id,
        authId,
        referralCode
      );
      if (awarded)
        message = "New user created with 100 points (referral bonus)!";
    }

    // Return freshest snapshot
    const fresh = privyId
      ? await prisma.user.findUnique({ where: { privyId } })
      : await prisma.user.findUnique({ where: { phantomId: phantomId! } });
    if (!fresh) {
      return NextResponse.json(
        { error: "User not found after creation" },
        { status: 500 }
      );
    }

    const isAdmin = isAdminEmail(fresh.email);
    return NextResponse.json({
      user: fresh,
      isNewUser: true,
      isAdmin,
      message,
    });
  } catch (error) {
    console.error("User POST API error:", error);
    // Prisma's code (e.g. P2022: a column the code expects isn't in the database yet) says what to fix
    const code = (error as Prisma.PrismaClientKnownRequestError)?.code;
    return NextResponse.json(
      { error: "Failed to process user data", ...(typeof code === "string" && /^P\d{4}$/.test(code) ? { code } : {}) },
      { status: 500 }
    );
  }
}

/* ------------------------------- GET ------------------------------- */

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const privyId = searchParams.get("privyId");
    const phantomId = searchParams.get("phantomId");
    
    if (!privyId && !phantomId) {
      return NextResponse.json(
        { error: "privyId or phantomId is required" },
        { status: 400 }
      );
    }

    const user = privyId
      ? await prisma.user.findUnique({ where: { privyId } })
      : await prisma.user.findUnique({ where: { phantomId: phantomId! } });
    
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const isAdmin = isAdminEmail(user.email);
    return NextResponse.json({ user, isAdmin });
  } catch (error) {
    console.error("User GET API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch user data" },
      { status: 500 }
    );
  }
}
