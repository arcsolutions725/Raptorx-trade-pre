import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishChecks, type StackItem, type StackWidget } from "@/lib/stacks/catalog";
import { uniqueStackItems } from "@/lib/stacks/items";
import { serializeStack, stackInclude, uniqueSlug } from "@/lib/stacks/server";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const userId = request.nextUrl.searchParams.get("userId");
    const row = await prisma.stack.findUnique({ where: { slug }, include: stackInclude });
    if (!row || (row.status !== "published" && row.ownerId !== userId)) {
      return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    }
    const follow = userId
      ? await prisma.stackFollow.findUnique({ where: { userId_stackId: { userId, stackId: row.id } } })
      : null;
    if (follow) {
      await prisma.stackFollow.update({ where: { id: follow.id }, data: { seenAt: new Date() } });
    }
    return NextResponse.json({
      stack: serializeStack(row, { following: !!follow }),
      mine: userId === row.ownerId,
    });
  } catch (error) {
    console.error("Get stack failed:", error);
    return NextResponse.json({ error: "Failed to load stack" }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const body = (await request.json()) as {
      userId?: string;
      name?: string;
      thesis?: string;
      why?: string;
      category?: string;
      tag?: string;
      theme?: string;
      customTheme?: unknown;
      layout?: StackWidget[];
      items?: StackItem[];
      coverImg?: string | null;
      accent?: string;
      publish?: boolean;
      changeNote?: string;
      slug?: string;
    };
    const row = await prisma.stack.findUnique({ where: { slug } });
    if (!row) return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    if (!body.userId || body.userId !== row.ownerId) {
      return NextResponse.json({ error: "Only the owner can edit this Stack" }, { status: 403 });
    }
    const next = {
      name: body.name?.trim() || row.name,
      slug: body.slug ? await uniqueSlug(body.slug, row.slug) : row.slug,
      thesis: body.thesis ?? row.thesis,
      why: body.why ?? row.why,
      category: body.category ?? row.category,
      tag: body.tag ?? row.tag,
      theme: body.theme ?? row.theme,
      customTheme: body.customTheme === undefined ? row.customTheme : body.customTheme,
      layout: (body.layout ?? row.layout) as StackWidget[],
      items: uniqueStackItems((body.items ?? row.items) as StackItem[]),
      coverImg: body.coverImg === undefined ? row.coverImg : body.coverImg,
      accent: body.accent ?? row.accent,
    };
    if (body.publish) {
      const checks = publishChecks(next);
      if (checks.some((c) => !c.ok)) {
        return NextResponse.json({ error: "Finish the publish checklist first", checks }, { status: 400 });
      }
    }
    const updated = await prisma.stack.update({
      where: { id: row.id },
      data: {
        ...next,
        customTheme: next.customTheme as Prisma.InputJsonValue | undefined,
        layout: next.layout as Prisma.InputJsonValue,
        items: next.items as Prisma.InputJsonValue,
        status: body.publish ? "published" : row.status,
        publishedAt: body.publish ? row.publishedAt ?? new Date() : row.publishedAt,
      },
      include: stackInclude,
    });
    if (body.publish && body.changeNote?.trim()) {
      await prisma.stackUpdate.create({
        data: {
          stackId: row.id,
          title: "What changed",
          body: body.changeNote.trim(),
          kind: "change",
        },
      });
    }
    const fresh = await prisma.stack.findUnique({ where: { id: row.id }, include: stackInclude });
    return NextResponse.json({ stack: serializeStack(fresh ?? updated) });
  } catch (error) {
    console.error("Update stack failed:", error);
    return NextResponse.json({ error: "Failed to update stack" }, { status: 500 });
  }
}
