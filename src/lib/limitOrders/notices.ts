import { prisma } from "@/lib/prisma";

export async function recordLimitNotice(userId: string, orderId: string, status: string, message: string) {
  await prisma.limitOrderNotice.create({
    data: { userId, orderId, status, message: message.slice(0, 240) },
  });
}

export async function listLimitNotices(userId: string) {
  const rows = await prisma.limitOrderNotice.findMany({
    where: { userId, readAt: null },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return {
    notices: rows.map((row) => ({
      id: row.id,
      orderId: row.orderId,
      status: row.status,
      message: row.message,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function markLimitNoticesRead(userId: string, ids: string[]) {
  if (!ids.length) return { updated: 0 };
  const result = await prisma.limitOrderNotice.updateMany({
    where: { userId, id: { in: ids } },
    data: { readAt: new Date() },
  });
  return { updated: result.count };
}
