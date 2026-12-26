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
    return { expired: expired.count, checked: 0, eligible: 0, reconciled, paused: true, enabled: false };
  }

  const open = await prisma.limitOrder.findMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] }, expiryAt: { gt: now } },
    orderBy: { createdAt: "asc" },
    take: 40,
  });

  let checked = 0;
  let eligible = 0;
  for (const order of open) {
    if (Date.now() - started > budgetMs) break;
    await prisma.limitOrder.updateMany({
      where: { id: order.id, status: { in: ["OPEN", "PAUSED"] } },
      data: { status: "CHECKING", lastCheckAt: new Date() },
    });
    const quote = order.quoteSymbol as LimitQuoteSymbol;
    const mode = (order.mode === "CAP" ? "cap" : "price") as LimitMode;
    const side = (order.side === "SELL" ? "sell" : "buy") as LimitSide;
    const snapshot = await loadLimitSnapshot(order.tokenAddress, quote);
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
        await tryFillLimitOrder(order.id);
        checked += 1;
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
        await tryFillLimitOrder(order.id);
        checked += 1;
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
    await prisma.limitOrderAttempt.create({
      data: {
        orderId: order.id,
        priceUsd: snapshot.priceUsd,
        circulatingMarketCap: snapshot.circulatingMarketCap,
        circulatingSupply: snapshot.circulatingSupply,
        quoteUsd: snapshot.quoteUsd,
        source: snapshot.source,
        sourceAgeMs: Math.max(0, Date.now() - Date.parse(snapshot.observedAt)),
        blockNumber: snapshot.blockNumber,
        supplyDefinition: snapshot.supplyDefinition,
        decision: note,
      },
    });
    checked += 1;
  }

  return { expired: expired.count, checked, eligible, reconciled, paused: Boolean(paused), enabled: true };
}
