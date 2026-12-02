/**
 * Shareable PnL cards: a frozen, public snapshot of one position or of the
 * whole portfolio. A card holds no wallet address, user id or email: only what
 * the image shows.
 */
import { randomUUID } from "node:crypto";
import type { User } from "@prisma/client";
import type { z } from "zod";
import {
  CARD_THEMES,
  PNL_PERIODS,
  TRADING_API,
  type PnlCard,
  type createPnlCardRequestSchema,
} from "@/lib/contracts/trading";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/apiError";
import { tierOf } from "@/lib/points/tiers";
import { siteUrl } from "./config";
import { portfolioPerformance, positionInView } from "./portfolio";

type CardInput = z.output<typeof createPnlCardRequestSchema>;

/** Share links are built when read, from the configured site (never stored). */
function withLinks(card: PnlCard): PnlCard {
  const site = siteUrl();
  const sharePath = `/pnl/${card.id}`;
  return { ...card, sharePath, shareUrl: `${site}${sharePath}`, imageUrl: `${site}${TRADING_API.pnlCardImage(card.id)}` };
}

/** A stored snapshot -> today's card shape (older cards lack the newer fields). */
export function upgradeSnapshot(raw: unknown): PnlCard {
  const s = raw as Partial<PnlCard>;
  return {
    ...(s as PnlCard),
    scope: s.scope === "portfolio" ? "portfolio" : "token",
    period: PNL_PERIODS.includes(s.period as never) ? s.period! : "ALL",
    theme: CARD_THEMES.includes(s.theme as never) ? s.theme! : "gold",
    tier: s.tier ?? "hatchling",
    walletLabel: s.walletLabel ?? "All wallets",
    valueUsd: s.valueUsd ?? null,
    tokenCount: s.tokenCount ?? null,
    spark: Array.isArray(s.spark) ? s.spark : [],
  };
}

/** Card ids are random UUIDs (122 random bits): links can't be guessed. */
export const CARD_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const priceUnavailable = () =>
  new ApiError(503, "UPSTREAM_UNAVAILABLE", "A price is unavailable right now. Try again shortly.");

export async function createCard(user: User, privyId: string, input: CardInput): Promise<PnlCard> {
  const { scope, period, theme, hideAmounts, wallet } = input;
  const perf = await portfolioPerformance(user.id, privyId, wallet, period);
  const id = randomUUID();
  const now = new Date();

  const base = {
    id,
    createdAt: now.toISOString(),
    sharePath: "",
    shareUrl: "",
    imageUrl: "",
    scope,
    period,
    theme,
    username: user.username,
    tier: tierOf(user.points).key,
    referralCode: input.includeReferral ? (user.referralCode ?? null) : null,
    walletLabel: perf.walletLabel,
    hideAmounts,
  };

  let card: PnlCard;
  if (scope === "portfolio") {
    const p = perf.portfolio;
    if (!perf.tokens.length) throw new ApiError(404, "NOT_FOUND", "You have no RaptorX trades yet.");
    if (p.pnlUsd == null) throw priceUnavailable();
    if (p.pnlPct == null) throw new ApiError(404, "NOT_FOUND", "You had no open positions in this period.");
    card = {
      ...base,
      token: null,
      positionStatus: null,
      result: p.pnlPct >= 0 ? "profit" : "loss",
      pnlPct: p.pnlPct,
      pnlUsd: hideAmounts ? null : p.pnlUsd,
      investedUsd: null,
      valueUsd: hideAmounts ? null : p.valueUsd,
      entryPriceUsd: null,
      exitPriceUsd: null,
      tokenCount: p.tokenCount,
      holdingSeconds: null,
      spark: p.spark,
    };
  } else {
    const address = input.token!.toLowerCase();
    const t = perf.tokens.find((x) => x.token.address.toLowerCase() === address);
    const pos = await positionInView(user.id, privyId, wallet, address);
    if (!t || !pos) throw new ApiError(404, "NOT_FOUND", "You have no RaptorX trades in this token.");
    if (t.pnlUsd == null) throw priceUnavailable();
    if (t.pnlPct == null) throw new ApiError(404, "NOT_FOUND", "You didn't hold this token in this period.");
    const first = pos.state.firstTradeAt ?? now;
    const end = t.status === "closed" ? (pos.state.lastTradeAt ?? now) : now;
    card = {
      ...base,
      token: t.token,
      positionStatus: t.status,
      result: t.pnlPct >= 0 ? "profit" : "loss",
      pnlPct: t.pnlPct,
      pnlUsd: hideAmounts ? null : t.pnlUsd,
      investedUsd: hideAmounts ? null : t.investedUsd,
      valueUsd: hideAmounts ? null : t.valueUsd,
      entryPriceUsd: t.entryPriceUsd,
      exitPriceUsd: t.exitPriceUsd,
      tokenCount: null,
      holdingSeconds: Math.max(0, Math.round((end.getTime() - first.getTime()) / 1000)),
      spark: t.spark,
    };
  }

  await prisma.pnlCard.create({
    data: {
      id,
      userId: user.id,
      tokenAddress: scope === "token" ? input.token!.toLowerCase() : null,
      hideAmounts,
      snapshot: card as object,
    },
  });
  return withLinks(card);
}

/** A live card's public snapshot, or null (unknown id, bad format, or deleted). */
export async function getCard(id: string): Promise<PnlCard | null> {
  if (!CARD_ID_RE.test(id)) return null;
  const row = await prisma.pnlCard.findFirst({ where: { id, deletedAt: null } });
  return row ? withLinks(upgradeSnapshot(row.snapshot)) : null;
}

/** Deletes the user's own card. Someone else's card answers 404, like a missing one. */
export async function deleteCard(userId: string, id: string): Promise<boolean> {
  if (!CARD_ID_RE.test(id)) return false;
  const res = await prisma.pnlCard.updateMany({ where: { id, userId, deletedAt: null }, data: { deletedAt: new Date() } });
  return res.count === 1;
}
