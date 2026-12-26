import { prisma } from "@/lib/prisma";
import { fillsPaused } from "./pause";
import { limitOrdersEnabled, limitOrdersShadow } from "./flags";

export async function limitOrderMetrics() {
  const [byStatus, paused, open, attempts, notices, filled, failed, stale, gas] = await Promise.all([
    prisma.limitOrder.groupBy({ by: ["status"], _count: { _all: true } }),
    fillsPaused(),
    prisma.limitOrder.count({ where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] } } }),
    prisma.limitOrderAttempt.count(),
    prisma.limitOrderNotice.count({ where: { readAt: null } }),
    prisma.limitOrder.count({ where: { status: "FILLED" } }),
    prisma.limitOrder.count({ where: { status: "FAILED" } }),
    prisma.limitOrderAttempt.count({ where: { sourceAgeMs: { gt: 90_000 } } }),
    prisma.limitOrder.findMany({ where: { status: "FILLED", fillGasWei: { not: null } }, select: { fillGasWei: true, submittedAt: true, filledAt: true, lastCheckNote: true } }),
  ]);
  const controls = await prisma.limitOrderControl.findMany();
  const evaluate = parseControl(controls.find((row) => row.id === "metrics-evaluate")?.reason);
  const coverage = parseControl(controls.find((row) => row.id === "coverage-report")?.reason);
  const gasWei = gas.reduce((sum, row) => sum + BigInt(row.fillGasWei || "0"), BigInt(0));
  const latencies = gas
    .filter((row) => row.submittedAt && row.filledAt)
    .map((row) => row.filledAt!.getTime() - row.submittedAt!.getTime());
  const reverts = await prisma.limitOrder.count({
    where: { lastCheckNote: { contains: "reverted" } },
  });
  const confirming = await prisma.limitOrder.count({ where: { status: { in: ["SUBMITTED", "CONFIRMING"] } } });
  return {
    enabled: limitOrdersEnabled(),
    shadow: limitOrdersShadow(),
    paused: Boolean(paused),
    pauseReason: paused,
    controls: controls.filter((row) => ["global", "router"].includes(row.id) || row.id.startsWith("token:")),
    open,
    attempts,
    unreadNotices: notices,
    filled,
    failed,
    staleInputs: stale,
    reverts,
    reconciliationGaps: confirming,
    fillGasWei: gasWei.toString(),
    triggerToSubmitMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    lastEvaluate: evaluate,
    coverage: coverage
      ? {
          checked: coverage.checked,
          priceOrders: coverage.priceOrders,
          capOrders: coverage.capOrders,
          neither: coverage.neither,
          reasons: coverage.reasons,
          at: coverage.at,
        }
      : null,
    byStatus: Object.fromEntries(byStatus.map((row) => [row.status, row._count._all])),
  };
}

function parseControl(reason: string | null | undefined): Record<string, any> | null {
  if (!reason) return null;
  try {
    return JSON.parse(reason) as Record<string, any>;
  } catch {
    return null;
  }
}
