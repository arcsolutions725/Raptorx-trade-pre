import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishChecks, STACK_TEMPLATES, type StackItem, type StackWidget } from "@/lib/stacks/catalog";
import { uniqueStackItems } from "@/lib/stacks/items";
import { serializeStack, stackInclude, uniqueSlug } from "@/lib/stacks/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const sort = request.nextUrl.searchParams.get("sort") || "top";
    const userId = request.nextUrl.searchParams.get("userId");
    const rows = await prisma.stack.findMany({
      where: { status: "published" },
      include: stackInclude,
      orderBy:
        sort === "followed"
          ? { followersCount: "desc" }
          : sort === "forked"
            ? { forksCount: "desc" }
            : sort === "newest"
              ? { publishedAt: "desc" }
              : [{ followersCount: "desc" }, { updatedAt: "desc" }],
    });
    const follows = userId
      ? await prisma.stackFollow.findMany({ where: { userId }, select: { stackId: true, seenAt: true } })
      : [];
    const followMap = new Map(follows.map((f) => [f.stackId, f.seenAt]));
    return NextResponse.json({
      stacks: rows.map((row) => {
        const seen = followMap.get(row.id);
        const latest = row.updates[0];
        return serializeStack(row, {
          following: !!seen,
          hasNew: !!(seen && latest && latest.createdAt > seen),
          lastUpdateTitle: latest?.title ?? null,
        });
      }),
    });
  } catch (error) {
    console.error("List stacks failed:", error);
    return NextResponse.json({ error: "Failed to load stacks" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userId?: string;
      name?: string;
      thesis?: string;
      why?: string;
      category?: string;
      tag?: string;
      template?: string;
      items?: StackItem[];
      layout?: StackWidget[];
      theme?: string;
      customTheme?: unknown;
      coverImg?: string | null;
      accent?: string;
      publish?: boolean;
      slug?: string;
    };
    if (!body.userId) return NextResponse.json({ error: "Sign in to create a Stack" }, { status: 401 });
    const name = (body.name || "Untitled Stack").trim();
    const template = STACK_TEMPLATES.find((t) => t.id === body.template) ?? STACK_TEMPLATES[0];
    const slug = await uniqueSlug(body.slug || name);
    if (body.publish) {
      const checks = publishChecks({
        name,
        slug,
        thesis: body.thesis?.trim() || "",
        why: body.why?.trim() || "",
        items: uniqueStackItems(body.items ?? []),
        layout: body.layout ?? template.layout,
      });
      if (checks.some((c) => !c.ok)) {
        return NextResponse.json({ error: "Finish the publish checklist first", checks }, { status: 400 });
      }
    }
    const row = await prisma.stack.create({
      data: {
        slug,
        ownerId: body.userId,
        name,
        thesis: body.thesis?.trim() || "",
        why: body.why?.trim() || "",
        category: body.category?.trim() || "Markets",
        tag: body.tag?.trim() || "",
        theme: body.theme || template.theme || "raptor",
        customTheme: (body.customTheme ?? undefined) as Prisma.InputJsonValue | undefined,
        coverImg: body.coverImg ?? null,
        accent: body.accent || "#FFB800",
        layout: (body.layout ?? template.layout) as Prisma.InputJsonValue,
        items: uniqueStackItems(body.items ?? []) as Prisma.InputJsonValue,
        status: body.publish ? "published" : "draft",
        publishedAt: body.publish ? new Date() : null,
      },
      include: stackInclude,
    });
    return NextResponse.json({ stack: serializeStack(row) });
  } catch (error) {
    console.error("Create stack failed:", error);
    return NextResponse.json({ error: "Failed to create stack" }, { status: 500 });
  }
}
