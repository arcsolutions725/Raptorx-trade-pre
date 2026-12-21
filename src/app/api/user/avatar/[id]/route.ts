/**
 * GET /api/user/avatar/<userId> → the picture the user uploaded (public, like the leaderboard).
 * Its URL carries ?v=<time of upload>, so a new picture is a new URL and this one can be cached for long.
 */
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-z0-9]{8,40}$/i.test(id)) return new Response(null, { status: 404 });
  const avatar = await prisma.userAvatar.findUnique({ where: { userId: id }, select: { data: true, mime: true } });
  if (!avatar) return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
  return new Response(new Uint8Array(avatar.data), {
    headers: {
      "Content-Type": avatar.mime,
      "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
