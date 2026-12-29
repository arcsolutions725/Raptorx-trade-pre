import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return NextResponse.json({ sources: [] });
  try {
    const rows = await prisma.newsSourceFollow.findMany({ where: { userId }, select: { source: true } });
    return NextResponse.json({ sources: rows.map((r) => r.source) });
  } catch (error) {
    console.error("News follow list failed:", error);
    return NextResponse.json({ error: "Failed to load follows" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId, source, follow } = (await request.json()) as {
      userId?: string;
      source?: string;
      follow?: boolean;
    };
    if (!userId || !source?.trim()) {
      return NextResponse.json({ error: "userId and source are required" }, { status: 400 });
    }
    const name = source.trim();
    if (follow === false) {
      await prisma.newsSourceFollow.deleteMany({ where: { userId, source: name } });
    } else {
      await prisma.newsSourceFollow.upsert({
        where: { userId_source: { userId, source: name } },
        update: {},
        create: { userId, source: name },
      });
    }
    const rows = await prisma.newsSourceFollow.findMany({ where: { userId }, select: { source: true } });
    return NextResponse.json({ sources: rows.map((r) => r.source) });
  } catch (error) {
    console.error("News follow failed:", error);
    return NextResponse.json({ error: "Failed to update follow" }, { status: 500 });
  }
}
