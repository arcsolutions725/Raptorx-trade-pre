import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ensureReportInShort } from "@/lib/reports/inShort";

export const maxDuration = 30;

/**
 * POST /api/reports/[id]/in-short → { ok, inShort }
 * The report's "In short" line; written once (DeepSeek) and saved for reports that predate it.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const uid = req.headers.get("x-user-id");
  if (!uid) return NextResponse.json({ ok: false, error: "Missing x-user-id header (User.cuid)." }, { status: 401 });
  if (!/^[a-z0-9]{8,40}$/i.test(id)) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  try {
    const user = await prisma.user.findUnique({ where: { id: uid }, select: { id: true } });
    if (!user) return NextResponse.json({ ok: false, error: "User not found" }, { status: 401 });
    const inShort = await ensureReportInShort(id);
    return NextResponse.json({ ok: true, inShort });
  } catch (err) {
    console.error(`[reports/in-short] ${id}:`, err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, inShort: null }, { status: 502 });
  }
}
