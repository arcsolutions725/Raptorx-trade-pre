import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const { userId, title, body, tag } = (await request.json()) as {
      userId?: string;
      title?: string;
      body?: string;
      tag?: string;
    };
    const stack = await prisma.stack.findUnique({ where: { slug } });
    if (!stack) return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    if (!userId || userId !== stack.ownerId) {
      return NextResponse.json({ error: "Only the owner can post an update" }, { status: 403 });
    }
    if (!title?.trim()) {
      return NextResponse.json({ error: "Add a short title so followers know what this update is about." }, { status: 400 });
    }
    const update = await prisma.stackUpdate.create({
      data: { stackId: stack.id, title: title.trim(), body: (body ?? "").trim(), tag: tag?.trim() || null, kind: "post" },
    });
    await prisma.stack.update({ where: { id: stack.id }, data: { updatedAt: new Date() } });
    return NextResponse.json({ update });
  } catch (error) {
    console.error("Post stack update failed:", error);
    return NextResponse.json({ error: "Failed to post update" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const userId = request.nextUrl.searchParams.get("userId");
    const id = request.nextUrl.searchParams.get("id");
    const stack = await prisma.stack.findUnique({ where: { slug } });
    if (!stack) return NextResponse.json({ error: "Stack not found" }, { status: 404 });
    if (!userId || userId !== stack.ownerId) {
      return NextResponse.json({ error: "Only the owner can delete an update" }, { status: 403 });
    }
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    await prisma.stackUpdate.deleteMany({ where: { id, stackId: stack.id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete stack update failed:", error);
    return NextResponse.json({ error: "Failed to delete update" }, { status: 500 });
  }
}
