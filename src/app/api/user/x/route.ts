/**
 * POST /api/user/x  (Authorization: Bearer <Privy access token>; optional "x-privy-id-token": <Privy identity token>)
 *
 * Copies the signed-in user's X account from Privy into their RaptorX account: handle, name, profile picture, and
 * the follower count from X's API (when X_BEARER_TOKEN is set). Run by the browser after login, after "Connect X",
 * and at most once a day after that (lib/x/profile xSyncDue).
 *
 * The X account is read from Privy on the server, never taken from the request, so nobody can claim another
 * account's handle or followers. First link: a made-up name ("Lion4821") becomes the X handle; a name the user
 * chose is kept. An X account removed in Privy is removed here too.
 */
import type { User as PrivyUser } from "@privy-io/server-auth";
import { prisma } from "@/lib/prisma";
import { ApiError, handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { requireUser } from "@/lib/auth/requireUser";
import { getPrivyClient } from "@/lib/auth/privy";
import { fetchXUser, xApiConfigured } from "@/lib/x/api";
import { isGeneratedUsername, isXHandle, xAvatarUrl, X_SYNC_EVERY_MS } from "@/lib/x/profile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CLEARED = {
  xUserId: null,
  xUsername: null,
  xName: null,
  xAvatarUrl: null,
  xFollowers: null,
  xSyncedAt: null,
} as const;

/**
 * The Privy user behind this request: from the identity token when sent (no Privy API call), else by id.
 * `linkedX`: the X account the RaptorX row holds. A token naming another one (a new link, or one disconnected
 * a moment ago that an older token still lists) is checked with Privy before it is believed.
 */
async function privyUserFor(request: Request, privyId: string, linkedX: string | null): Promise<PrivyUser> {
  const privy = getPrivyClient();
  const idToken = request.headers.get("x-privy-id-token")?.trim();
  if (idToken) {
    try {
      const u = await privy.getUser({ idToken });
      if (u.id === privyId && (u.twitter?.subject ?? null) === linkedX) return u;
    } catch {
      /* identity tokens off in the Privy dashboard, or expired: look the user up instead */
    }
  }
  try {
    // rate-limited by Privy, so the browser calls this route only when an X sync is due (lib/x/profile xSyncDue)
    return await privy.getUserById(privyId);
  } catch {
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Couldn't reach the sign-in service. Try again.");
  }
}

/** The X handle as the RaptorX username, or the handle plus a short number when someone already has it. */
async function freeUsernameFor(handle: string, userId: string): Promise<string | null> {
  const candidates = [handle, ...Array.from({ length: 5 }, () => `${handle}_${Math.floor(Math.random() * 900) + 100}`)];
  for (const name of candidates) {
    const taken = await prisma.user.findUnique({ where: { username: name }, select: { id: true } });
    if (!taken || taken.id === userId) return name;
  }
  return null;
}

export async function POST(request: Request) {
  return handle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`x-sync:${privyId}`, 10, 60_000);

    const privyUser = await privyUserFor(request, privyId, user.xUserId);
    const tw = privyUser.twitter;

    // no X account in Privy (never linked, or removed): nothing to show
    if (!tw?.subject) {
      if (!user.xUserId) return privateJson({ user });
      const cleared = await prisma.user.update({ where: { id: user.id }, data: CLEARED });
      return privateJson({ user: cleared });
    }

    const firstLink = user.xUserId !== tw.subject;
    const lastSync = user.xSyncedAt?.getTime() ?? 0;
    const due = firstLink || Date.now() - lastSync >= X_SYNC_EVERY_MS - 60 * 60 * 1000;
    if (!due) return privateJson({ user });

    // X's own answer is the freshest (handle and picture can change after login); Privy's is the fallback
    const fromX = xApiConfigured() ? await fetchXUser(tw.subject, tw.username) : null;
    const handleNow = isXHandle(fromX?.username) ? fromX!.username! : isXHandle(tw.username) ? tw.username : null;
    const nameNow = (fromX?.name ?? tw.name ?? null)?.slice(0, 80) ?? null;
    const avatarNow = xAvatarUrl(fromX?.avatarUrl ?? tw.profilePictureUrl ?? null);
    const followers = fromX?.followers ?? (firstLink ? null : user.xFollowers);

    let username = user.username;
    if (firstLink && handleNow && isGeneratedUsername(user.username)) {
      username = (await freeUsernameFor(handleNow, user.id)) ?? user.username;
    }

    const save = (name: string) =>
      prisma.$transaction(async (tx) => {
        // Privy lets one X account belong to one login, so another row holding it is stale (a removed login)
        await tx.user.updateMany({ where: { xUserId: tw.subject, NOT: { id: user.id } }, data: CLEARED });
        return tx.user.update({
          where: { id: user.id },
          data: {
            username: name,
            xUserId: tw.subject,
            xUsername: handleNow,
            xName: nameNow,
            xAvatarUrl: avatarNow,
            xFollowers: followers,
            xSyncedAt: new Date(),
          },
        });
      });
    try {
      return privateJson({ user: await save(username) });
    } catch (e) {
      // someone took the handle as a username a moment ago: keep the current name
      if (username !== user.username && (e as { code?: string })?.code === "P2002") {
        return privateJson({ user: await save(user.username) });
      }
      throw e;
    }
  });
}
