/**
 * Watch open limit orders. A target makes an order eligible. A fill is
 * submitted only when a fresh route meets the signed limit after fees.
 */
import { prisma } from "@/lib/prisma";
import { assessLimitEligibility, loadLimitSnapshot } from "./eligibility";
import { fillsPaused, reconcileOpenFills, tryFillLimitOrder } from "./fill";
import type { LimitQuoteSymbol } from "./math";
import {
  capEligible,
  effectiveLimit,
  impliedPrice,
  priceEligible,
  type LimitMode,
  type LimitSide,
} from "./math";

export async function evaluateOpenLimitOrders(budgetMs = 50_000) {
  const started = Date.now();
  const now = new Date();
  const reconciled = await reconcileOpenFills();
  const paused = await fillsPaused();
  const expired = await prisma.limitOrder.updateMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] }, expiryAt: { lte: now } },
    data: { status: "EXPIRED", statusReason: "The order expired." },
  });

  const open = await prisma.limitOrder.findMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] }, expiryAt: { gt: now } },
    orderBy: { createdAt: "asc" },
    take: 40,
  });

  let checked = 0;
  let eligible = 0;
  for (const order of open) {
    if (Date.now() - started > budgetMs) break;
    const quote = order.quoteSymbol as LimitQuoteSymbol;
    const mode = (order.mode === "CAP" ? "cap" : "price") as LimitMode;
    const side = (order.side === "SELL" ? "sell" : "buy") as LimitSide;
    const snapshot = await loadLimitSnapshot(order.tokenAddress, quote);
    const eligibility = assessLimitEligibility(snapshot, mode);
    let note = eligibility.reasons[0] ?? "Checked.";
    let nextStatus: "OPEN" | "PAUSED" = "OPEN";

    if ((mode === "price" && !eligibility.priceOrders) || (mode === "cap" && !eligibility.capOrders)) {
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
      if (hit) eligible += 1;
      if (hit && !paused) {
        await tryFillLimitOrder(order.id);
        checked += 1;
        continue;
      }
    }

    await prisma.limitOrder.update({
      where: { id: order.id },
      data: {
        status: nextStatus,
        statusReason: nextStatus === "PAUSED" ? note : null,
        lastCheckAt: new Date(),
        lastCheckNote: note,
      },
    });
    await prisma.limitOrderAttempt.create({
      data: {
        orderId: order.id,
        priceUsd: snapshot.priceUsd,
        circulatingMarketCap: snapshot.circulatingMarketCap,
        circulatingSupply: snapshot.circulatingSupply,
        quoteUsd: snapshot.quoteUsd,
        decision: note,
      },
    });
    checked += 1;
  }

  return { expired: expired.count, checked, eligible, reconciled, paused: Boolean(paused) };
}
