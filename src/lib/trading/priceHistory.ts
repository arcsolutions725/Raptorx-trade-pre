/**
 * Price history of traded tokens, for PnL over time: GeckoTerminal candles of
 * the token's deepest pool, cached in the database. Best effort: without it,
 * PnL uses the prices of the user's own trades. Display only, never amounts.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { describeError } from "@/lib/http/apiError";
import { cleanSeries, type PricePoint } from "@/lib/pnl/history";

const GECKO = "https://api.geckoterminal.com/api/v2/networks/base/pools";
const TIMEOUT_MS = 3_500;
/** At most this many candle requests per user request: the rest fill in next time. */
const MAX_FETCHES = 6;
const HOUR_MS = 3_600_000;
const HOURLY_TTL_MS = 2 * HOUR_MS;
const DAILY_TTL_MS = 24 * HOUR_MS;
/** Hourly candles reach back about 41 days (1000 candles). */
const HOURLY_REACH_MS = 40 * 24 * HOUR_MS;

/** GeckoTerminal's free limit is about 30 a minute; after a 429, pause. */
const WINDOW_MS = 60_000;
const PER_WINDOW = 20;
let windowStart = 0;
let windowCount = 0;
let pausedUntil = 0;

function mayFetch(now: number): boolean {
  if (now < pausedUntil) return false;
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    windowCount = 0;
  }
  if (windowCount >= PER_WINDOW) return false;
  windowCount += 1;
  return true;
}

/** GeckoTerminal's ohlcv answer -> price points. Anything unexpected -> []. */
export function parseCandles(json: unknown): PricePoint[] {
  const list = (json as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const points: PricePoint[] = [];
  for (const row of list.slice(0, 1_000)) {
    if (Array.isArray(row) && typeof row[0] === "number" && typeof row[4] === "number") points.push([row[0], row[4]]);
  }
  return cleanSeries(points);
}

/**
 * True when the candles look like this token's price: the last close is within
 * 20x of the current price (else they may be the pool's other token).
 */
export function plausible(points: readonly PricePoint[], priceNow: number | null): boolean {
  if (!points.length) return false;
  if (priceNow == null || priceNow <= 0) return true;
  const ratio = points[points.length - 1][1] / priceNow;
  return ratio > 1 / 20 && ratio < 20;
}

async function fetchCandles(pool: string, token: string, unit: "hour" | "day"): Promise<PricePoint[] | null> {
  if (!mayFetch(Date.now())) return null;
  const url = `${GECKO}/${pool.toLowerCase()}/ohlcv/${unit}?aggregate=1&limit=1000&currency=usd&token=${token}`;
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429) pausedUntil = Date.now() + WINDOW_MS;
    if (!res.ok) return null;
    return parseCandles(await res.json());
  } catch (err) {
    console.warn("[portfolio] price history unavailable:", describeError(err));
    return null;
  }
}

const asPoints = (v: Prisma.JsonValue): PricePoint[] => (Array.isArray(v) ? cleanSeries(v as unknown as PricePoint[]) : []);
const asJson = (p: readonly PricePoint[]) => p.map(([t, x]) => [t, Number(x.toPrecision(8))]) as Prisma.InputJsonValue;

export interface HistoryRequest {
  /** Lowercase. */
  address: string;
  pool: string | null;
  priceNow: number | null;
}

/** Price points per token covering `from` to now where possible. */
export async function priceHistory(tokens: readonly HistoryRequest[], from: Date): Promise<Map<string, PricePoint[]>> {
  const out = new Map<string, PricePoint[]>();
  if (!tokens.length) return out;
  const rows = new Map(
    (await prisma.tokenPriceHistory.findMany({ where: { tokenAddress: { in: tokens.map((t) => t.address) } } })).map(
      (r) => [r.tokenAddress, r],
    ),
  );
  const now = Date.now();
  const needsDaily = now - from.getTime() > HOURLY_REACH_MS;
  let budget = MAX_FETCHES;

  await Promise.all(
    tokens.map(async (t) => {
      const row = rows.get(t.address);
      let hourly = row ? asPoints(row.hourly) : [];
      let daily = row ? asPoints(row.daily) : [];
      const data: { hourly?: Prisma.InputJsonValue; hourlyAt?: Date; daily?: Prisma.InputJsonValue; dailyAt?: Date } = {};
      if (t.pool && budget > 0 && now - (row?.hourlyAt?.getTime() ?? 0) > HOURLY_TTL_MS) {
        budget -= 1;
        const p = await fetchCandles(t.pool, t.address, "hour");
        if (p) {
          data.hourlyAt = new Date();
          if (plausible(p, t.priceNow)) {
            hourly = p;
            data.hourly = asJson(p);
          }
        }
      }
      if (t.pool && needsDaily && budget > 0 && now - (row?.dailyAt?.getTime() ?? 0) > DAILY_TTL_MS) {
        budget -= 1;
        const p = await fetchCandles(t.pool, t.address, "day");
        if (p) {
          data.dailyAt = new Date();
          if (plausible(p, t.priceNow)) {
            daily = p;
            data.daily = asJson(p);
          }
        }
      }
      if (Object.keys(data).length) {
        await prisma.tokenPriceHistory
          .upsert({ where: { tokenAddress: t.address }, create: { tokenAddress: t.address, ...data }, update: data })
          .catch((err) => console.warn("[portfolio] price history not saved:", describeError(err)));
      }
      // Daily candles cover the time before the hourly ones.
      const firstHourly = hourly.length ? hourly[0][0] : Infinity;
      out.set(t.address, [...daily.filter(([at]) => at < firstHourly), ...hourly]);
    }),
  );
  return out;
}
