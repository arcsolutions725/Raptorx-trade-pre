/**
 * The user's own profile picture (Authorization: Bearer <Privy access token>).
 *   POST   body: the image itself (WebP, PNG or JPEG, at most 200 KB; the browser crops it to 256x256) → { user }
 *   DELETE → { user }: back to the X picture, or the animal avatar
 * The picture is served by GET /api/user/avatar/<userId>.
 */
import { prisma } from "@/lib/prisma";
import { ApiError, handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { requireUser } from "@/lib/auth/requireUser";
import { AVATAR_MAX_BYTES, sniffImageType } from "@/lib/profile/username";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`avatar:${user.id}`, 6, 60_000);
    if (Number(request.headers.get("content-length") ?? "0") > AVATAR_MAX_BYTES) {
      throw new ApiError(400, "VALIDATION_FAILED", "That picture is too large.");
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > AVATAR_MAX_BYTES) {
      throw new ApiError(400, "VALIDATION_FAILED", "That picture is too large.");
    }
    const mime = sniffImageType(bytes);
    if (!mime) throw new ApiError(400, "VALIDATION_FAILED", "Use a JPEG, PNG or WebP picture.");

    const data = Buffer.from(bytes);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.userAvatar.upsert({ where: { userId: user.id }, create: { userId: user.id, data, mime }, update: { data, mime } });
      return tx.user.update({
        where: { id: user.id },
        data: { avatarUrl: `/api/user/avatar/${user.id}?v=${Date.now().toString(36)}` },
      });
    });
    return privateJson({ user: updated });
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`avatar:${user.id}`, 6, 60_000);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.userAvatar.deleteMany({ where: { userId: user.id } });
      return tx.user.update({ where: { id: user.id }, data: { avatarUrl: null } });
    });
    return privateJson({ user: updated });
  });
}
