import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeStack, stackInclude, uniqueSlug } from "@/lib/stacks/server";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const { userId } = (await request.json()) as { userId?: string };
    if (!userId) return NextResponse.json({ error: "Sign in to fork" }, { status: 401 });
    const source = await prisma.stack.findUnique({ where: { slug } });
    if (!source || source.status !== "published") {
      return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    }
    const copy = await prisma.stack.create({
      data: {
        slug: await uniqueSlug(`${source.name} fork`),
        ownerId: userId,
        name: `${source.name} fork`,
        thesis: source.thesis,
        why: source.why,
        category: source.category,
        tag: source.tag,
        theme: source.theme,
        customTheme: source.customTheme ?? undefined,
        layout: source.layout ?? [],
        items: source.items ?? [],
        coverImg: source.coverImg,
        accent: source.accent,
        forkedFromId: source.id,
        status: "draft",
      },
      include: stackInclude,
    });
    await prisma.stack.update({ where: { id: source.id }, data: { forksCount: { increment: 1 } } });
    return NextResponse.json({ stack: serializeStack(copy) });
  } catch (error) {
    console.error("Fork failed:", error);
    return NextResponse.json({ error: "Failed to fork stack" }, { status: 500 });
  }
}
