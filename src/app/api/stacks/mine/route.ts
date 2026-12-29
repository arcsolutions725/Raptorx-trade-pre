import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rewardUsd, serializeStack, stackInclude } from "@/lib/stacks/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "userId is required" }, { status: 400 });
  try {
    const stacks = await prisma.stack.findMany({
      where: { ownerId: userId },
      include: stackInclude,
      orderBy: { updatedAt: "desc" },
    });
    const claims = await prisma.stackClaim.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
    const earned = rewardUsd(stacks);
    const claimed = claims.reduce((s, c) => s + c.amountUsd, 0);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    return NextResponse.json({
      stacks: stacks.map((s) => serializeStack(s)),
      rewards: {
        earned,
        available: Math.max(0, earned - claimed),
        claimed,
        thisMonth: claims.filter((c) => c.createdAt >= monthStart).reduce((s, c) => s + c.amountUsd, 0),
        forks: stacks.reduce((s, x) => s + x.forksCount, 0),
        followers: stacks.reduce((s, x) => s + x.followersCount, 0),
      },
      claims,
    });
  } catch (error) {
    console.error("My stacks failed:", error);
    return NextResponse.json({ error: "Failed to load your stacks" }, { status: 500 });
  }
}
