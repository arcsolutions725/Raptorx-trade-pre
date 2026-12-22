/**
 * The token chart's timeframes (owner, 2026-12-02: 1s … 1M and ALL) and where their candles come from.
 * GeckoTerminal has 1m / 5m / 15m, 1h / 4h and 1D; the sizes between are put together from the next smaller
 * one. 1s is made from the pool's latest trades. The daily sizes use our own daily history (/api/token-candles),
 * which goes back to the token's start, and GeckoTerminal's 180 days when that has nothing.
 * GeckoTerminal is called from the visitor's browser (~30 calls a minute each): when it refuses or fails, the
 * minute and hour sizes come from our server (/api/token-candles, Birdeye, cached) instead of "busy".
 */
import {
  fetchPoolCandles,
  fetchPoolTrades,
  gtResting,
  type Candle,
  type PoolTrade,
} from "@/lib/api/geckoterminal";

export type ChartFrameId =
  | "1s" | "1m" | "3m" | "5m" | "15m" | "30m"
  | "1h" | "4h" | "8h"
  | "1D" | "3D" | "7D" | "1M" | "ALL";

type Source =
  | { kind: "trades"; step: number }
  | { kind: "gt"; unit: "minute" | "hour"; aggregate: number; step: number }
  | { kind: "daily"; step: number | "month" | "all" };

export type ChartFrame = {
  id: ChartFrameId;
  /** "15 minutes", next to the short label in the list */
  name: string;
  group: "Seconds" | "Minutes" | "Hours" | "Days";
  /** how often the newest candle is read again */
  refreshMs: number;
  /** DexScreener's embed (pools GeckoTerminal doesn't cover) */
  embed: string;
  /** day candles and up: the axis shows dates, not times */
  dates: boolean;
  source: Source;
};

const M = 60;
const H = 3600;
const D = 86_400;

export const CHART_FRAMES: ChartFrame[] = [
  { id: "1s", name: "1 second", group: "Seconds", refreshMs: 6_000, embed: "1S", dates: false, source: { kind: "trades", step: 1 } },
  { id: "1m", name: "1 minute", group: "Minutes", refreshMs: 20_000, embed: "1", dates: false, source: { kind: "gt", unit: "minute", aggregate: 1, step: M } },
  { id: "3m", name: "3 minutes", group: "Minutes", refreshMs: 30_000, embed: "3", dates: false, source: { kind: "gt", unit: "minute", aggregate: 1, step: 3 * M } },
  { id: "5m", name: "5 minutes", group: "Minutes", refreshMs: 30_000, embed: "5", dates: false, source: { kind: "gt", unit: "minute", aggregate: 5, step: 5 * M } },
  { id: "15m", name: "15 minutes", group: "Minutes", refreshMs: 60_000, embed: "15", dates: false, source: { kind: "gt", unit: "minute", aggregate: 15, step: 15 * M } },
  { id: "30m", name: "30 minutes", group: "Minutes", refreshMs: 60_000, embed: "30", dates: false, source: { kind: "gt", unit: "minute", aggregate: 15, step: 30 * M } },
  { id: "1h", name: "1 hour", group: "Hours", refreshMs: 60_000, embed: "60", dates: false, source: { kind: "gt", unit: "hour", aggregate: 1, step: H } },
  { id: "4h", name: "4 hours", group: "Hours", refreshMs: 120_000, embed: "240", dates: false, source: { kind: "gt", unit: "hour", aggregate: 4, step: 4 * H } },
  { id: "8h", name: "8 hours", group: "Hours", refreshMs: 120_000, embed: "480", dates: false, source: { kind: "gt", unit: "hour", aggregate: 4, step: 8 * H } },
  { id: "1D", name: "1 day", group: "Days", refreshMs: 300_000, embed: "1D", dates: true, source: { kind: "daily", step: D } },
  { id: "3D", name: "3 days", group: "Days", refreshMs: 300_000, embed: "3D", dates: true, source: { kind: "daily", step: 3 * D } },
  { id: "7D", name: "7 days", group: "Days", refreshMs: 300_000, embed: "1W", dates: true, source: { kind: "daily", step: 7 * D } },
  { id: "1M", name: "1 month", group: "Days", refreshMs: 300_000, embed: "1M", dates: true, source: { kind: "daily", step: "month" } },
  { id: "ALL", name: "All time", group: "Days", refreshMs: 300_000, embed: "1D", dates: true, source: { kind: "daily", step: "all" } },
];

export const DEFAULT_CHART_FRAME: ChartFrameId = "15m";

export const chartFrame = (id: string | null | undefined): ChartFrame =>
  CHART_FRAMES.find((f) => f.id === id) ??
  (CHART_FRAMES.find((f) => f.id === DEFAULT_CHART_FRAME) as ChartFrame);

/** Weeks start on Monday (1 January 1970 was a Thursday). */
const WEEK_OFFSET = 4 * D;

const bucketOf = (t: number, step: number | "month"): number => {
  if (step === "month") {
    const d = new Date(t * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  }
  const off = step === 7 * D ? WEEK_OFFSET : 0;
  return Math.floor((t - off) / step) * step + off;
};

/** Candles of one size put together into a bigger one (oldest first, in and out). */
export function mergeCandles(list: Candle[], step: number | "month"): Candle[] {
  const out: Candle[] = [];
  for (const c of list) {
    const t = bucketOf(c.t, step);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else {
      out.push({ ...c, t });
    }
  }
  return out;
}

/**
 * Candles from single trades (1s). A second without a trade has no candle. Each candle opens where the one
 * before it closed, as exchanges draw them.
 */
export function candlesFromTrades(trades: PoolTrade[], step: number): Candle[] {
  const out: Candle[] = [];
  const seq = trades.filter((t) => t.price > 0 && Number.isFinite(t.at)).sort((a, b) => a.at - b.at);
  for (const t of seq) {
    const at = Math.floor(t.at / 1000 / step) * step;
    const last = out[out.length - 1];
    if (last && last.t === at) {
      last.h = Math.max(last.h, t.price);
      last.l = Math.min(last.l, t.price);
      last.c = t.price;
      last.v += t.usd;
    } else {
      const open = last ? last.c : t.price;
      out.push({ t: at, o: open, h: Math.max(open, t.price), l: Math.min(open, t.price), c: t.price, v: t.usd });
    }
  }
  return out;
}

/** ALL: the whole life of the token on one screen, in candles of a sensible size. */
function allTime(daily: Candle[]): Candle[] {
  const n = daily.length;
  if (n <= 200) return daily;
  if (n <= 600) return mergeCandles(daily, 3 * D);
  return mergeCandles(daily, 7 * D);
}

/**
 * Our server's candles for a Base token (/api/token-candles: Birdeye, else the pool's from GeckoTerminal read
 * by the server): [] when it has none.
 */
function fetchOwnCandles(token: string, type: string, signal?: AbortSignal, pool?: string): Promise<Candle[]> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(token)) return Promise.resolve([]);
  const q = new URLSearchParams({ address: token, type });
  if (pool) q.set("pool", pool);
  return fetch(`/api/token-candles?${q}`, { signal })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (Array.isArray(j?.candles) ? (j.candles as Candle[]) : []))
    .catch(() => [] as Candle[]);
}

/** Our server's size for each GeckoTerminal timeframe (Birdeye has them all, the in-between ones too). */
const OWN_TYPE: Partial<Record<ChartFrameId, string>> = {
  "1m": "1m",
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1H",
  "4h": "4H",
  "8h": "8H",
};

async function fetchDaily(network: string, pool: string, token: string, signal?: AbortSignal): Promise<Candle[]> {
  const own = fetchOwnCandles(token, "1D", signal, pool);
  const gt = fetchPoolCandles(network, pool, token, { unit: "day", aggregate: 1, limit: 1000 }, signal).catch(
    (e: unknown) => e as Error,
  );
  const [a, b] = await Promise.all([own, gt]);
  if (b instanceof Error) {
    if (a.length) return a;
    throw b;
  }
  if (a.length <= b.length) return b;
  // older days from our history; the days GeckoTerminal has come from the pool the chart shows
  const from = b.length ? b[0].t : Infinity;
  return [...a.filter((c) => c.t < from), ...b];
}

/** Trades seen while this page is open, per pool: the API only lists the latest 300. */
const tradeLog = new Map<string, Map<string, PoolTrade>>();
const MAX_TRADES = 3000;

async function fetchTradeCandles(network: string, pool: string, token: string, step: number, signal?: AbortSignal) {
  const key = `${network}:${pool}:${token}`;
  const log = tradeLog.get(key) ?? new Map<string, PoolTrade>();
  for (const t of await fetchPoolTrades(network, pool, token, signal)) log.set(t.id, t);
  let rows = [...log.values()];
  if (rows.length > MAX_TRADES) {
    rows = rows.sort((a, b) => b.at - a.at).slice(0, MAX_TRADES);
    log.clear();
    rows.forEach((t) => log.set(t.id, t));
  }
  if (tradeLog.size > 4) tradeLog.clear();
  tradeLog.set(key, log);
  return candlesFromTrades(rows, step);
}

/** The pool's candles for a timeframe, oldest first. */
export async function fetchFrameCandles(
  frame: ChartFrame,
  network: string,
  pool: string,
  token: string,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const s = frame.source;
  if (s.kind === "trades") return fetchTradeCandles(network, pool, token, s.step, signal);
  if (s.kind === "gt") {
    const ownType = OWN_TYPE[frame.id];
    const fromServer = async (err: unknown): Promise<Candle[]> => {
      const own = ownType ? await fetchOwnCandles(token, ownType, signal, pool) : [];
      if (own.length >= 2) return own;
      throw err;
    };
    // refused a moment ago: straight to the server, no waiting on another refusal
    if (gtResting()) return fromServer(new Error("GeckoTerminal 429 (resting)"));
    const base = s.aggregate * (s.unit === "minute" ? M : H);
    const whole = base === s.step;
    try {
      const list = await fetchPoolCandles(
        network,
        pool,
        token,
        { unit: s.unit, aggregate: s.aggregate, limit: whole ? 400 : 1000 },
        signal,
      );
      const candles = whole ? list : mergeCandles(list, s.step);
      // pools it barely covers (new coins, some Uniswap v4 pools): our server may have more
      if (candles.length < 2 && ownType) {
        const own = await fetchOwnCandles(token, ownType, signal, pool);
        if (own.length > candles.length) return own;
      }
      return candles;
    } catch (err) {
      if (signal?.aborted) throw err;
      return fromServer(err);
    }
  }
  const daily = await fetchDaily(network, pool, token, signal);
  if (s.step === "all") {
    // a coin that is days old: its hours say more than three day candles
    if (daily.length < 30) {
      const hours = await fetchPoolCandles(network, pool, token, { unit: "hour", aggregate: 1, limit: 1000 }, signal).catch(
        () => [] as Candle[],
      );
      const merged = hours.length > 240 ? mergeCandles(hours, 4 * H) : hours;
      if (merged.length > daily.length) return merged;
    }
    return allTime(daily);
  }
  return s.step === D ? daily : mergeCandles(daily, s.step);
}
