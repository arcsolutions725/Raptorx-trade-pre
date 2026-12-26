import { prisma } from "@/lib/prisma";
import { fillsPaused } from "./pause";
import { limitOrdersEnabled, limitOrdersShadow } from "./flags";

export async function limitOrderMetrics() {
  const [byStatus, paused, open, attempts, notices] = await Promise.all([
    prisma.limitOrder.groupBy({ by: ["status"], _count: { _all: true } }),
    fillsPaused(),
    prisma.limitOrder.count({ where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] } } }),
    prisma.limitOrderAttempt.count(),
    prisma.limitOrderNotice.count({ where: { readAt: null } }),
  ]);
  const controls = await prisma.limitOrderControl.findMany();
  return {
    enabled: limitOrdersEnabled(),
    shadow: limitOrdersShadow(),
    paused: Boolean(paused),
    pauseReason: paused,
    controls,
    open,
    attempts,
    unreadNotices: notices,
    byStatus: Object.fromEntries(byStatus.map((row) => [row.status, row._count._all])),
  };
}
