/**
 * Rows from Limitless's public portfolio, GET /portfolio/{account}/positions (no sign-in). Pure.
 *
 * Each `clob[]` entry is one market: `market` (slug, title, status, closed, conditionId, negRiskRequestId,
 * yesPositionId / noPositionId, venue, collateralToken), `positions.yes|no` (cost, marketValue, realisedPnl,
 * unrealizedPnl: raw 6-decimal USDC strings), `tokensBalance.yes|no` (shares held, raw 6-decimal strings) and
 * `orders.liveOrders` (the wallet's resting orders in that market). Checked against the live API 2026-12-08.
 *
 * Shares come from `tokensBalance` (the 12-05 audit: the old code used `cost`, a raw USDC figure, as shares).
 */

const RAW = 1e6;

export interface LimitlessPositionRow {
  id: string;
  marketSlug: string;
  market: string;
  outcome: "Yes" | "No";
  /** Shares held (from tokensBalance). */
  shares: number;
  /** Same as `shares` (the My orders table shows `size`). */
  size: number;
  balance: number;
  /** What the position cost, USDC. */
  costUsd: number;
  /** Current value, USDC. */
  valueUsd: number;
  tokenId?: string;
  status?: string;
  marketClosed: boolean;
  closed?: number;
  expirationDate?: string;
  rewards?: string;
  conditionId?: string;
  negRisk: boolean;
  winningOutcomeIndex: number | null;
}

export interface LimitlessLiveOrder {
  id: string;
  marketSlug: string;
  market: string;
  outcome: "Yes" | "No" | null;
  side: "BUY" | "SELL";
  /** 0-1 */
  price: number;
  /** Shares. */
  originalSize: number;
  remainingSize: number;
  createdAt: string | null;
  ownerId: number | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

function rewardsText(rewards: any): string | undefined {
  if (rewards == null) return undefined;
  if (typeof rewards === "string" || typeof rewards === "number") return String(rewards);
  if (typeof rewards === "object" && "userRewards" in rewards) {
    const n = Number(rewards.userRewards);
    if (Number.isFinite(n)) return (n / RAW).toFixed(2);
  }
  return undefined;
}

function clobEntries(payload: any): any[] {
  if (Array.isArray(payload?.clob)) return payload.clob;
  return [];
}

/** One row per outcome the wallet holds shares of. */
export function flattenLimitlessPositions(payload: any): LimitlessPositionRow[] {
  const out: LimitlessPositionRow[] = [];
  for (const entry of clobEntries(payload)) {
    const m = entry?.market ?? {};
    const slug = String(m.slug ?? "");
    if (!slug) continue;
    const closed = m.closed === true;
    for (const outcome of ["Yes", "No"] as const) {
      const key = outcome === "Yes" ? "yes" : "no";
      const sharesRaw = num(entry?.tokensBalance?.[key]);
      if (!(sharesRaw > 0)) continue;
      const pos = entry?.positions?.[key] ?? {};
      const shares = sharesRaw / RAW;
      const valueUsd = num(pos.marketValue) / RAW;
      out.push({
        id: `${slug}:${key}`,
        marketSlug: slug,
        market: String(m.title ?? slug),
        outcome,
        shares,
        size: shares,
        balance: shares,
        costUsd: num(pos.cost) / RAW,
        valueUsd,
        tokenId: (outcome === "Yes" ? m.yesPositionId : m.noPositionId) ?? undefined,
        status: m.status ? String(m.status) : undefined,
        marketClosed: closed,
        closed: closed ? valueUsd : undefined,
        expirationDate: m.deadline ?? m.expirationDate ?? undefined,
        rewards: rewardsText(entry?.rewards),
        conditionId: m.conditionId ?? undefined,
        negRisk: !!m.negRiskRequestId,
        winningOutcomeIndex: typeof m.winningOutcomeIndex === "number" ? m.winningOutcomeIndex : null,
      });
    }
  }
  return out;
}

/** Shares held in one market, by outcome. */
export function sharesInMarket(rows: readonly { marketSlug?: string; outcome?: string; shares?: number; size?: unknown }[], slug: string) {
  let yes = 0;
  let no = 0;
  for (const r of rows) {
    if (r.marketSlug !== slug) continue;
    const s = typeof r.shares === "number" ? r.shares : num(r.size);
    if (!(s > 0)) continue;
    if (r.outcome === "Yes") yes += s;
    else if (r.outcome === "No") no += s;
  }
  return { yes, no };
}

/** The wallet's resting orders across all markets (each entry's `orders.liveOrders`), newest first. */
export function limitlessLiveOrders(payload: any): LimitlessLiveOrder[] {
  const out: LimitlessLiveOrder[] = [];
  for (const entry of clobEntries(payload)) {
    const m = entry?.market ?? {};
    const slug = String(m.slug ?? "");
    const live = entry?.orders?.liveOrders;
    if (!slug || !Array.isArray(live)) continue;
    for (const o of live) {
      if (typeof o?.id !== "string" || (o.status && o.status !== "LIVE")) continue;
      const token = String(o.token ?? "");
      const outcome =
        token && token === String(m.yesPositionId ?? "") ? "Yes" : token && token === String(m.noPositionId ?? "") ? "No" : null;
      out.push({
        id: o.id,
        marketSlug: slug,
        market: String(m.title ?? slug),
        outcome,
        side: o.side === "SELL" ? "SELL" : "BUY",
        price: num(o.price),
        originalSize: num(o.originalSize) / RAW,
        remainingSize: num(o.remainingSize) / RAW,
        createdAt: typeof o.createdAt === "string" ? o.createdAt : null,
        ownerId: Number.isInteger(o.ownerId) ? o.ownerId : null,
      });
    }
  }
  return out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}
/* eslint-enable @typescript-eslint/no-explicit-any */
