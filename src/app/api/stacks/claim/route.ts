import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rewardUsd } from "@/lib/stacks/server";

export async function POST(request: NextRequest) {
  try {
    const { userId } = (await request.json()) as { userId?: string };
    if (!userId) return NextResponse.json({ error: "Sign in to claim" }, { status: 401 });
    const stacks = await prisma.stack.findMany({ where: { ownerId: userId } });
    const claims = await prisma.stackClaim.findMany({ where: { userId } });
    const available = Math.max(0, rewardUsd(stacks) - claims.reduce((s, c) => s + c.amountUsd, 0));
    if (available < 0.01) return NextResponse.json({ error: "Nothing to claim yet" }, { status: 400 });
    const claim = await prisma.stackClaim.create({ data: { userId, amountUsd: available } });
    return NextResponse.json({ claim, available: 0 });
  } catch (error) {
    console.error("Claim failed:", error);
    return NextResponse.json({ error: "Failed to claim rewards" }, { status: 500 });
  }
}
