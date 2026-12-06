/**
 * Polymarket Data API v2 (server side). v1 was retired on 2026-11-02 and now answers 410 "Data API v1 has been
 * retired" (docs: migrate/data-api-v1-to-v2). v2 wraps payloads in `{ data, pagination }`, uses snake_case,
 * pages with an opaque `next_cursor`, takes `condition` instead of `market` and rejects `offset` with 400.
 *
 * The screens still read the v1 camelCase position rows (hooks/useUserPosition.ts), so rows are converted here.
 */

export const POLYMARKET_DATA_API = "https://data-api.polymarket.com";

/** A v2 position row (live sample 2026-12-05). */
export interface PositionRowV2 {
  proxy_wallet: string;
  token_id: string;
  condition_id: string;
  current_size: number;
  avg_price: number;
  entry_cost_usdc?: number;
  total_cost_usdc?: number;
  current_price: number;
  current_value: number;
  total_size?: number;
  realized_pnl?: number;
  unrealized_pnl?: number;
  percent_pnl?: number;
  percent_realized_pnl?: number;
  status?: string;
  redeemable?: boolean;
  mergeable?: boolean;
  negative_risk?: boolean;
  title?: string;
  slug?: string;
  icon?: string;
  event_id?: string | number;
  event_slug?: string;
  outcome?: string;
  outcome_index?: number;
  opposite_outcome?: string;
  opposite_token_id?: string;
  end_date?: string;
}

/** The v1 row shape the app reads (hooks/useUserPosition.ts `PolymarketPosition`). */
export interface PositionRowV1 {
  proxyWallet: string;
  asset: string;
  conditionId: string;
  size: number;
  avgPrice: number;
  initialValue: number;
  currentValue: number;
  cashPnl: number;
  percentPnl: number;
  totalBought: number;
  realizedPnl: number;
  percentRealizedPnl: number;
  curPrice: number;
  redeemable: boolean;
  mergeable: boolean;
  title: string;
  slug: string;
  icon: string;
  eventSlug: string;
  eventId?: string;
  outcome: string;
  outcomeIndex: number;
  oppositeOutcome: string;
  oppositeAsset: string;
  endDate: string;
  negativeRisk: boolean;
}

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
};

export function toV1Position(r: PositionRowV2): PositionRowV1 {
  const size = num(r.current_size);
  const avgPrice = num(r.avg_price);
  const initialValue = r.entry_cost_usdc != null ? num(r.entry_cost_usdc) : avgPrice * size;
  const currentValue = num(r.current_value);
  return {
    proxyWallet: r.proxy_wallet,
    asset: r.token_id,
    conditionId: r.condition_id,
    size,
    avgPrice,
    initialValue,
    currentValue,
    cashPnl: r.unrealized_pnl != null ? num(r.unrealized_pnl) : currentValue - initialValue,
    percentPnl: num(r.percent_pnl),
    totalBought: r.total_size != null ? num(r.total_size) : size,
    realizedPnl: num(r.realized_pnl),
    percentRealizedPnl: num(r.percent_realized_pnl),
    curPrice: num(r.current_price),
    redeemable: Boolean(r.redeemable),
    mergeable: Boolean(r.mergeable),
    title: r.title ?? "",
    slug: r.slug ?? "",
    icon: r.icon ?? "",
    eventSlug: r.event_slug ?? "",
    eventId: r.event_id != null ? String(r.event_id) : undefined,
    outcome: r.outcome ?? "",
    outcomeIndex: num(r.outcome_index),
    oppositeOutcome: r.opposite_outcome ?? "",
    oppositeAsset: r.opposite_token_id ?? "",
    endDate: r.end_date ?? "",
    negativeRisk: Boolean(r.negative_risk),
  };
}

type Page<T> = { data?: T[] | null; pagination?: { next_cursor?: string | null; has_more?: boolean } };

/** Every row of a v2 list (cursor paging), up to `maxPages` pages. */
export async function fetchV2List<T>(path: string, params: Record<string, string>, maxPages = 5): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < maxPages; page++) {
    const qs = new URLSearchParams(params);
    if (cursor) qs.set("cursor", cursor);
    const res = await fetch(`${POLYMARKET_DATA_API}${path}?${qs}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Polymarket data API ${path}: HTTP ${res.status}`);
    const body = (await res.json()) as Page<T>;
    rows.push(...(body.data ?? []));
    cursor = body.pagination?.next_cursor;
    if (!cursor || body.pagination?.has_more === false) break;
  }
  return rows;
}

/** A user's open and redeemable positions, as v1 rows (redeemable ones too, for the Claim button). */
export async function fetchUserPositionsV1(user: string): Promise<PositionRowV1[]> {
  const [open, redeemable] = await Promise.all([
    fetchV2List<PositionRowV2>("/v2/positions", { user, status: "OPEN", limit: "500" }),
    fetchV2List<PositionRowV2>("/v2/positions", { user, status: "REDEEMABLE", limit: "500" }).catch(() => []),
  ]);
  const seen = new Set<string>();
  const out: PositionRowV1[] = [];
  for (const r of [...open, ...redeemable]) {
    if (!r?.token_id || seen.has(r.token_id)) continue;
    seen.add(r.token_id);
    out.push(toV1Position(r));
  }
  return out;
}

/** A v2 trade row (live sample 2026-12-05), converted to the v1 camelCase trade the activity feed reads. */
export function toV1Trade(r: Record<string, unknown>): Record<string, unknown> {
  const s = (k: string) => (r[k] == null ? "" : String(r[k]));
  return {
    proxyWallet: s("proxy_wallet"),
    side: s("side"),
    asset: s("token_id"),
    conditionId: s("condition_id"),
    size: num(r.size),
    price: num(r.price),
    timestamp: num(r.timestamp),
    title: s("title"),
    slug: s("slug"),
    icon: s("icon"),
    eventSlug: s("event_slug"),
    outcome: s("outcome"),
    outcomeIndex: num(r.outcome_index),
    name: s("name"),
    pseudonym: s("pseudonym"),
    bio: s("bio"),
    profileImage: s("profile_image"),
    profileImageOptimized: s("profile_image_optimized"),
    transactionHash: s("transaction_hash"),
  };
}

/** A v2 holder row, in the v1 field names the holders route maps from. */
export function toV1Holder(h: Record<string, unknown>): Record<string, unknown> {
  return {
    proxyWallet: h.proxy_wallet ?? "",
    amount: num(h.amount),
    name: h.name ?? "",
    pseudonym: h.pseudonym ?? "",
    profileImage: h.profile_image ?? "",
    profileImageOptimized: h.profile_image_optimized ?? "",
    outcomeIndex: num(h.outcome_index),
  };
}
