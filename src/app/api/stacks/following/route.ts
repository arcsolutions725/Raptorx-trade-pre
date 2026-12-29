import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeStack, stackInclude } from "@/lib/stacks/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return NextResponse.json({ stacks: [], sources: [] });
  try {
    const [follows, sources] = await Promise.all([
      prisma.stackFollow.findMany({
        where: { userId },
        include: { stack: { include: stackInclude } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.newsSourceFollow.findMany({ where: { userId }, select: { source: true } }),
    ]);
    return NextResponse.json({
      stacks: follows
        .filter((f) => f.stack.status === "published")
        .map((f) => {
          const latest = f.stack.updates[0];
          return serializeStack(f.stack, {
            following: true,
            hasNew: !!(latest && latest.createdAt > f.seenAt),
            lastUpdateTitle: latest?.title ?? null,
          });
        }),
      sources: sources.map((s) => s.source),
    });
  } catch (error) {
    console.error("Following failed:", error);
    return NextResponse.json({ error: "Failed to load following" }, { status: 500 });
  }
}
