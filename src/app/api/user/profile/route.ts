/**
 * PATCH /api/user/profile  (Authorization: Bearer <Privy access token>)
 *   { username: "New_Name" }  → the name the user typed (lib/profile/username rules)
 *   { useXHandle: true }      → the handle of the X account linked to this account
 * → { user }
 *
 * Usernames are unique whatever their case ("raven" and "Raven" can't both exist). The X handle is read from
 * the account (copied from Privy by POST /api/user/x), never from the request.
 */
import { prisma } from "@/lib/prisma";
import { ApiError, handle, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { requireUser } from "@/lib/auth/requireUser";
import { cleanUsername, usernameProblem } from "@/lib/profile/username";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const invalid = (message: string) => new ApiError(400, "VALIDATION_FAILED", message, { username: message });
const TAKEN = "That name is taken. Try another.";

export async function PATCH(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`profile:${user.id}`, 10, 60_000);
    const body = (await readJson(request)) as { username?: unknown; useXHandle?: unknown } | null;

    let name: string;
    if (body?.useXHandle === true) {
      // the user's own, verified X handle: X's rules, not ours
      if (!user.xUserId || !user.xUsername) throw invalid("Connect your X account first.");
      name = user.xUsername;
    } else {
      name = cleanUsername(body?.username);
      const problem = usernameProblem(name, user.username);
      if (problem) throw invalid(problem);
    }
    if (name === user.username) return privateJson({ user });

    const clash = await prisma.user.findFirst({
      where: { username: { equals: name, mode: "insensitive" }, NOT: { id: user.id } },
      select: { id: true },
    });
    if (clash) throw invalid(TAKEN);
    try {
      return privateJson({ user: await prisma.user.update({ where: { id: user.id }, data: { username: name } }) });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") throw invalid(TAKEN);
      throw e;
    }
  });
}
