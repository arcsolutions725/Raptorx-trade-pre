/**
 * Watch open limit orders. A target makes an order eligible. A fill is
 * submitted only when a fresh route meets the signed limit after fees.
 */
import { prisma } from "@/lib/prisma";
import { assessLimitEligibility, loadLimitSnapshot } from "./eligibility";
import { fillsPaused, reconcileOpenFills, tryFillLimitOrder } from "./fill";
import { limitOrdersEnabled } from "./flags";
import { recordLimitNotice } from "./notices";
import type { LimitQuoteSymbol } from "./math";
import {
  capEligible,
  effectiveLimit,
  impliedPrice,
  priceEligible,
  type LimitMode,
  type LimitSide,
} from "./math";

const SUPPLY_SHOCK = 0.25;

export async function evaluateOpenLimitOrders(budgetMs = 50_000) {
  const started = Date.now();
  const now = new Date();
  const reconciled = await reconcileOpenFills();
  const paused = await fillsPaused();
  const expiring = await prisma.limitOrder.findMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] }, expiryAt: { lte: now } },
    select: { id: true, userId: true },
  });
  const expired = await prisma.limitOrder.updateMany({
    where: { id: { in: expiring.map((row) => row.id) }, status: { in: ["OPEN", "CHECKING", "PAUSED"] } },
    data: { status: "EXPIRED", statusReason: "The order expired.", leaseUntil: null, leaseOwner: null },
  });
  for (const row of expiring) await recordLimitNotice(row.userId, row.id, "EXPIRED", "Limit order expired.");

  if (!limitOrdersEnabled()) {
    const disabled = { expired: expired.count, checked: 0, eligible: 0, reconciled, paused: true, enabled: false, missedFills: 0, latencyMs: Date.now() - started };
    await saveEvaluateMetrics(disabled);
    return disabled;
  }

  const open = await prisma.limitOrder.findMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] }, expiryAt: { gt: now } },
    orderBy: { createdAt: "asc" },
    take: 80,
  });

  const groups = new Map<string, typeof open>();
  for (const order of open) {
    const key = `${order.tokenAddress}:${order.quoteSymbol}`;
    const list = groups.get(key) ?? [];
    list.push(order);
    groups.set(key, list);
  }

  let checked = 0;
  let eligible = 0;
  let missedFills = 0;
  for (const orders of groups.values()) {
    if (Date.now() - started > budgetMs) break;
    const quote = orders[0].quoteSymbol as LimitQuoteSymbol;
    const snapshot = await loadLimitSnapshot(orders[0].tokenAddress, quote);
    const ranked = [...orders].sort((left, right) => distanceToTarget(left, snapshot) - distanceToTarget(right, snapshot));
    for (const order of ranked) {
      if (Date.now() - started > budgetMs) break;
      await prisma.limitOrder.updateMany({
        where: { id: order.id, status: { in: ["OPEN", "PAUSED"] } },
        data: { status: "CHECKING", lastCheckAt: new Date() },
      });
      const mode = (order.mode === "CAP" ? "cap" : "price") as LimitMode;
      const side = (order.side === "SELL" ? "sell" : "buy") as LimitSide;
      const eligibility = assessLimitEligibility(snapshot, mode);
      let note = eligibility.reasons[0] ?? "Checked.";
      let nextStatus: "OPEN" | "PAUSED" = "OPEN";

      const last = await prisma.limitOrderAttempt.findFirst({
        where: { orderId: order.id, circulatingSupply: { not: null } },
        orderBy: { createdAt: "desc" },
      });
      if (
        mode === "cap" &&
        last?.circulatingSupply &&
        snapshot.circulatingSupply &&
        Math.abs(snapshot.circulatingSupply - last.circulatingSupply) / last.circulatingSupply > SUPPLY_SHOCK
      ) {
        nextStatus = "PAUSED";
        note = "Circulating supply changed sharply. Cap orders stay paused until supply is stable.";
      } else if ((mode === "price" && !eligibility.priceOrders) || (mode === "cap" && !eligibility.capOrders)) {
        nextStatus = "PAUSED";
      } else if (mode === "price" && snapshot.priceQuote != null) {
        const hit = priceEligible(side, String(snapshot.priceQuote), order.priceGuard);
        note = hit
          ? "Target reached. Waiting for a route that meets the signed limit."
          : "Watching the price target.";
        if (hit) eligible += 1;
        if (hit && !paused) {
          const fillStarted = Date.now();
          const result = await tryFillLimitOrder(order.id);
          if (result === "skipped") missedFills += 1;
          checked += 1;
          await saveAttempt(order.id, snapshot, `${note} Fill check ${result} in ${Date.now() - fillStarted}ms.`);
          continue;
        }
      } else if (mode === "cap" && snapshot.circulatingMarketCap != null && snapshot.circulatingSupply != null && snapshot.quoteUsd != null) {
        const live = impliedPrice(Number(order.target), snapshot.circulatingSupply, snapshot.quoteUsd);
        const guard = effectiveLimit(side, order.priceGuard, live);
        const hit = capEligible(side, snapshot.circulatingMarketCap, Number(order.target));
        note = hit
          ? `Cap target reached. Effective limit ${guard}. Waiting for a route that meets the signed limit.`
          : "Watching the circulating-cap target.";
        if (hit && guard !== order.priceGuard) {
          note = `${note} The live guard is ${guard}. Cancel and replace if you want a new signed limit.`;
        }
        if (hit) eligible += 1;
        if (hit && !paused) {
          const fillStarted = Date.now();
          const result = await tryFillLimitOrder(order.id);
          if (result === "skipped") missedFills += 1;
          checked += 1;
          await saveAttempt(order.id, snapshot, `${note} Fill check ${result} in ${Date.now() - fillStarted}ms.`);
          continue;
        }
      }

      if (nextStatus === "PAUSED" && order.status !== "PAUSED") {
        await recordLimitNotice(order.userId, order.id, "PAUSED", note);
      }
      await prisma.limitOrder.update({
        where: { id: order.id },
        data: {
          status: nextStatus,
          statusReason: nextStatus === "PAUSED" ? note : null,
          lastCheckAt: new Date(),
          lastCheckNote: note,
          leaseUntil: null,
          leaseOwner: null,
        },
      });
      await saveAttempt(order.id, snapshot, note);
      checked += 1;
    }
  }

  const result = {
    expired: expired.count,
    checked,
    eligible,
    reconciled,
    paused: Boolean(paused),
    enabled: true,
    missedFills,
    latencyMs: Date.now() - started,
    assets: groups.size,
  };
  await saveEvaluateMetrics(result);
  return result;
}

function distanceToTarget(
  order: { mode: string; side: string; target: string; priceGuard: string },
  snapshot: Awaited<ReturnType<typeof loadLimitSnapshot>>,
): number {
  if (order.mode === "CAP" && snapshot.circulatingMarketCap != null) {
    return Math.abs(snapshot.circulatingMarketCap - Number(order.target));
  }
  if (snapshot.priceQuote != null) return Math.abs(snapshot.priceQuote - Number(order.priceGuard));
  return Number.POSITIVE_INFINITY;
}

async function saveAttempt(
  orderId: string,
  snapshot: Awaited<ReturnType<typeof loadLimitSnapshot>>,
  decision: string,
) {
  await prisma.limitOrderAttempt.create({
    data: {
      orderId,
      priceUsd: snapshot.priceUsd,
      circulatingMarketCap: snapshot.circulatingMarketCap,
      circulatingSupply: snapshot.circulatingSupply,
      quoteUsd: snapshot.quoteUsd,
      source: snapshot.source,
      sourceAgeMs: snapshot.sourceAgeMs,
      blockNumber: snapshot.blockNumber,
      supplyDefinition: snapshot.supplyDefinition,
      decision,
    },
  });
}

async function saveEvaluateMetrics(result: Record<string, unknown>) {
  await prisma.limitOrderControl.upsert({
    where: { id: "metrics-evaluate" },
    create: { id: "metrics-evaluate", paused: false, reason: JSON.stringify({ ...result, at: new Date().toISOString() }) },
    update: { reason: JSON.stringify({ ...result, at: new Date().toISOString() }) },
  });
}
