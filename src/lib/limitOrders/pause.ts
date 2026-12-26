import { prisma } from "@/lib/prisma";

export type PauseScope = "global" | "router" | `token:${string}`;

export async function fillsPaused(tokenAddress?: string): Promise<string | null> {
  if (process.env.LIMIT_ORDERS_PAUSED === "true") return "Limit fills are paused.";
  const ids = ["global", "router"];
  if (tokenAddress) ids.push(`token:${tokenAddress.toLowerCase()}`);
  const rows = await prisma.limitOrderControl.findMany({ where: { id: { in: ids }, paused: true } });
  const hit = rows[0];
  return hit ? hit.reason || "Limit fills are paused." : null;
}

export async function setLimitPause(scope: string, paused: boolean, reason: string | null) {
  const id = normalizeScope(scope);
  const row = await prisma.limitOrderControl.upsert({
    where: { id },
    create: { id, paused, reason },
    update: { paused, reason },
  });
  return { id: row.id, paused: row.paused, reason: row.reason };
}

function normalizeScope(scope: string): string {
  const value = scope.trim().toLowerCase();
  if (value === "global" || value === "router") return value;
  if (/^token:0x[a-f0-9]{40}$/.test(value)) return value;
  throw new Error("Pause scope must be global, router, or token:<address>.");
}
