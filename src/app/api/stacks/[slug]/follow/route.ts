import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const { userId, follow } = (await request.json()) as { userId?: string; follow?: boolean };
    if (!userId) return NextResponse.json({ error: "Sign in to follow" }, { status: 401 });
    const stack = await prisma.stack.findUnique({ where: { slug } });
    if (!stack || stack.status !== "published") {
      return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    }
    if (follow === false) {
      const gone = await prisma.stackFollow.deleteMany({ where: { userId, stackId: stack.id } });
      if (gone.count) {
        await prisma.stack.update({
          where: { id: stack.id },
          data: { followersCount: { decrement: 1 } },
        });
      }
    } else {
      const existing = await prisma.stackFollow.findUnique({
        where: { userId_stackId: { userId, stackId: stack.id } },
      });
      if (!existing) {
        await prisma.stackFollow.create({ data: { userId, stackId: stack.id } });
        await prisma.stack.update({
          where: { id: stack.id },
          data: { followersCount: { increment: 1 } },
        });
      }
    }
    const fresh = await prisma.stack.findUnique({ where: { id: stack.id } });
    return NextResponse.json({ following: follow !== false, followersCount: fresh?.followersCount ?? 0 });
  } catch (error) {
    console.error("Follow stack failed:", error);
    return NextResponse.json({ error: "Failed to update follow" }, { status: 500 });
  }
}
