/**
 * The user's portfolio on Base: holdings and value of their wallets, PnL of
 * their RaptorX trades, both over time, and the numbers behind the share card.
 *
 * Wallets come from the database (trading wallets, synced from Privy) and from
 * Privy (outside wallets the user linked), never from the browser: a request
 * can only choose among the user's own.
 */
import type { Trade as TradeRow } from "@prisma/client";
import { getAddress } from "viem";
import {
  BASE_CHAIN_ID,
  PAY_TOKENS,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  findPayToken,
  type Address,
  type PnlPeriod,
  type TokenInfo,
} from "@/lib/contracts/trading";
import type {
  PortfolioHistory,
  PortfolioHolding,
  PortfolioPerformance,
  PortfolioRange,
  PortfolioSummary,
  PortfolioTotals,
  PortfolioWallet,
  TokenPerformance,
} from "@/lib/contracts/portfolio";
import { prisma } from "@/lib/prisma";
import { getPrivyClient } from "@/lib/auth/privy";
import { ApiError, describeError } from "@/lib/http/apiError";
import { summarizePositions } from "@/lib/pnl/averageCost";
import {
  percent,
  periodPnl,
  pnlSeries,
  snapshotAt,
  snapshotKeep,
  sparkShape,
  startOfHour,
  timeGrid,
  type PricePoint,
  type TokenHistory,
} from "@/lib/pnl/history";
import { roundPct, roundPrice, roundUsd, tokenAmount } from "@/lib/pnl/present";
import { readWallets } from "./chain";
import { usdValue } from "./format";
import { MIN_LISTED_LIQUIDITY_USD, isPopularToken, looksLikeSpam, tokensToCheck } from "./holdings";
import { getMarkets, getTokenInfo, payTokenPriceUsd, type MarketData } from "./market";
import { MAX_TRADES, computePosition, type ComputedPosition } from "./pnl";
import { priceHistory } from "./priceHistory";
import { externalEthereumWallets } from "./wallets";

const ZERO = BigInt(0);
const ALL = "all" as const;
type WalletView = typeof ALL | Address;

/* ------------------------------------------------------------------ wallets */

const MAX_EXTERNAL = 5;
const EXTERNAL_TTL_MS = 60_000;
const externalCache = new Map<string, { at: number; list: { address: string; client: string | null }[] }>();

const CLIENT_LABEL: Record<string, string> = {
  metamask: "MetaMask",
  coinbase_wallet: "Coinbase Wallet",
  base_account: "Base Account",
  phantom: "Phantom",
  rabby_wallet: "Rabby Wallet",
  rainbow: "Rainbow",
  okx_wallet: "OKX Wallet",
  trust: "Trust Wallet",
  wallet_connect: "WalletConnect",
};

async function externalWallets(privyId: string): Promise<{ list: { address: string; client: string | null }[]; ok: boolean }> {
  const hit = externalCache.get(privyId);
  if (hit && Date.now() - hit.at < EXTERNAL_TTL_MS) return { list: hit.list, ok: true };
  try {
    const user = await getPrivyClient().getUserById(privyId);
    const list = externalEthereumWallets(user.linkedAccounts).slice(0, MAX_EXTERNAL);
    if (externalCache.size > 10_000) externalCache.clear();
    externalCache.set(privyId, { at: Date.now(), list });
    return { list, ok: true };
  } catch (err) {
    console.warn("[portfolio] linked wallets unavailable:", describeError(err));
    return { list: hit?.list ?? [], ok: false };
  }
}

/** The user's wallets: trading wallets first (the active one first), then linked outside wallets. */
export async function portfolioWallets(userId: string, privyId: string): Promise<{ wallets: PortfolioWallet[]; ok: boolean }> {
  const [rows, external] = await Promise.all([
    prisma.wallet.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    externalWallets(privyId),
  ]);
  const own = [...rows].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  const wallets: PortfolioWallet[] = own.map((w) => ({
    address: getAddress(w.address),
    kind: w.kind === "IMPORTED" ? "imported" : "generated",
    label: w.kind === "IMPORTED" ? "Imported wallet" : "RaptorX Base wallet",
    client: null,
    isActive: w.isActive,
    canTrade: true,
  }));
  const taken = new Set(rows.map((w) => w.address));
  for (const e of external.list) {
    if (taken.has(e.address)) continue;
    wallets.push({
      address: getAddress(e.address),
      kind: "external",
      label: (e.client && CLIENT_LABEL[e.client]) || "Connected wallet",
      client: e.client,
      isActive: false,
      canTrade: false,
    });
  }
  return { wallets, ok: external.ok };
}

/* --------------------------------------------------------------------- view */

interface PositionView extends ComputedPosition {
  /** Lowercase. */
  address: string;
  change24hPct: number | null;
  pool: string | null;
  keptRatio: number;
}

interface View {
  wallet: WalletView;
  walletLabel: string;
  wallets: PortfolioWallet[];
  positions: PositionView[];
  holdings: PortfolioHolding[];
  totals: PortfolioTotals;
  coverage: "all" | "known";
  partial: boolean;
  at: Date;
}

const VIEW_TTL_MS = 15_000;
const viewCache = new Map<string, { at: number; view: Promise<View> }>();

/** The computed portfolio, shared by calls within a few seconds (one page load makes several). */
export function loadView(userId: string, privyId: string, wallet: string): Promise<View> {
  const key = `${userId}:${wallet.toLowerCase()}`;
  const now = Date.now();
  const hit = viewCache.get(key);
  if (hit && now - hit.at < VIEW_TTL_MS) return hit.view;
  const view = buildView(userId, privyId, wallet);
  viewCache.set(key, { at: now, view });
  view.catch(() => viewCache.delete(key));
  if (viewCache.size > 1_000) {
    for (const [k, v] of viewCache) if (now - v.at > VIEW_TTL_MS) viewCache.delete(k);
  }
  return view;
}

/** Forget what was computed for this user (after a trade or a wallet change). */
export function forgetViews(userId: string, privyId?: string): void {
  if (privyId) externalCache.delete(privyId);
  for (const k of viewCache.keys()) if (k.startsWith(`${userId}:`)) viewCache.delete(k);
}

const change = (valueUsd: number, pct: number) => valueUsd - valueUsd / (1 + pct / 100);

async function buildView(userId: string, privyId: string, walletParam: string): Promise<View> {
  const { wallets, ok: walletsOk } = await portfolioWallets(userId, privyId);
  const wanted = walletParam.toLowerCase();
  const chosen = wanted === ALL ? null : wallets.find((w) => w.address.toLowerCase() === wanted);
  if (wanted !== ALL && !chosen) throw new ApiError(403, "FORBIDDEN", "That wallet isn't linked to your account.");
  const selected = chosen ? [chosen] : wallets;

  const rows = await prisma.trade.findMany({
    where: { userId, status: "CONFIRMED", ...(chosen ? { walletAddress: { in: [wanted, chosen.address] } } : {}) },
    orderBy: { createdAt: "asc" },
    take: MAX_TRADES,
  });
  const byToken = new Map<string, TradeRow[]>();
  for (const r of rows) {
    const list = byToken.get(r.tokenAddress) ?? [];
    list.push(r);
    byToken.set(r.tokenAddress, list);
  }

  // Balances of every selected wallet, for every token worth checking.
  const addresses = selected.map((w) => w.address);
  const { trusted, own, found, coverage } = await tokensToCheck(addresses, [...byToken.keys()]);
  const read = await readWallets(addresses, trusted, [own, found]).catch((err) => {
    console.warn("[portfolio] balance read failed:", describeError(err));
    return addresses.map(() => null);
  });
  if (addresses.length && read.every((r) => r === null)) {
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
  }
  let partial = !walletsOk || read.some((r) => r === null);

  const held = new Map<string, bigint>();
  let native = ZERO;
  for (const r of read) {
    if (!r) continue;
    native += r.native;
    for (const [t, v] of r.tokens) if (v > ZERO) held.set(t, (held.get(t) ?? ZERO) + v);
  }
  /** Undefined when some wallet's balance of this token is unknown. */
  const heldOf = (t: string): bigint | undefined =>
    read.some((r) => r === null || !r.tokens.has(t)) ? undefined : (held.get(t) ?? ZERO);

  const usdcKey = USDC_BASE_ADDRESS.toLowerCase();
  const tokenKeys = [...new Set([...byToken.keys(), ...held.keys()])].filter((t) => t !== usdcKey);
  const [markets, ethMarkets, ethPrice] = await Promise.all([
    getMarkets(tokenKeys),
    getMarkets([PAY_TOKENS.ETH.address]),
    payTokenPriceUsd(PAY_TOKENS.ETH.address),
  ]);
  // Prices that couldn't be asked for (not: a token without a market) leave values out.
  if (tokenKeys.some((t) => !markets.get(t)?.answered)) partial = true;

  // PnL positions from RaptorX trades.
  const positions: PositionView[] = [...byToken].map(([address, list]) => {
    const m = markets.get(address);
    const p = computePosition(list, m, heldOf(address));
    if (p.priceIsStale && p.state.holdingRaw > ZERO) partial = true;
    return {
      ...p,
      address,
      change24hPct: m?.change24hPct ?? null,
      pool: m?.pairAddress ?? null,
      keptRatio: p.state.holdingRaw > ZERO ? Number((p.valuation.holdingRaw * BigInt(1e9)) / p.state.holdingRaw) / 1e9 : 1,
    };
  });
  const positionOf = new Map(positions.map((p) => [p.address, p]));

  // Holdings.
  const holdings: PortfolioHolding[] = [];
  let dayChange = 0;
  const add = (
    token: TokenInfo,
    raw: bigint,
    price: number | null,
    changePct: number | null,
    amountIn: (i: number) => bigint,
    p: PositionView | null,
  ) => {
    const valueUsd = usdValue(raw, token.decimals, price);
    if (valueUsd != null && changePct != null) dayChange += change(valueUsd, changePct);
    const v = p && p.valuation.status === "open" && p.valuation.costBasisUsd > 0 ? p.valuation : null;
    holdings.push({
      token,
      amount: tokenAmount(raw, token.decimals),
      wallets: addresses
        .map((address, i) => ({ address, raw: amountIn(i) }))
        .filter((x) => x.raw > ZERO)
        .map((x) => ({ address: x.address, amount: tokenAmount(x.raw, token.decimals) })),
      priceUsd: price == null ? null : roundPrice(price),
      change24hPct: changePct == null ? null : roundPct(changePct),
      valueUsd: valueUsd == null ? null : roundUsd(valueUsd),
      allocationPct: null,
      avgCostUsd: v?.avgEntryPriceUsd != null ? roundPrice(v.avgEntryPriceUsd) : null,
      costBasisUsd: v ? roundUsd(v.costBasisUsd) : null,
      unrealizedPnlUsd: v?.unrealizedPnlUsd != null ? roundUsd(v.unrealizedPnlUsd) : null,
      unrealizedPnlPct: v?.unrealizedPnlUsd != null ? roundPct((v.unrealizedPnlUsd / v.costBasisUsd) * 100) : null,
      tradable: !findPayToken(token.address) && token.address.toLowerCase() !== WETH_BASE_ADDRESS.toLowerCase(),
    });
  };

  const ethChange = ethMarkets.get(PAY_TOKENS.ETH.address.toLowerCase())?.change24hPct ?? null;
  if (native > ZERO && ethPrice == null) partial = true;
  add(PAY_TOKENS.ETH, native, ethPrice, ethChange, (i) => read[i]?.native ?? ZERO, null);
  const tokenIn = (t: string) => (i: number) => read[i]?.tokens.get(t) ?? ZERO;
  if ((held.get(usdcKey) ?? ZERO) > ZERO) add(PAY_TOKENS.USDC, held.get(usdcKey)!, 1, 0, tokenIn(usdcKey), null);

  const listed = [...held].filter(([t]) => t !== usdcKey);
  const infos = await Promise.all(
    listed.map(async ([t]): Promise<TokenInfo | null> => {
      const p = positionOf.get(t);
      if (p) return p.token;
      const m = markets.get(t);
      if (!worthListing(t, m)) return null;
      try {
        const info = await getTokenInfo(t as Address);
        return info && !(looksLikeSpam(info.symbol, info.name) && !isPopularToken(t)) ? info : null;
      } catch (err) {
        console.warn("[portfolio] token lookup failed:", describeError(err));
        partial = true;
        return null;
      }
    }),
  );
  listed.forEach(([t, raw], i) => {
    const info = infos[i];
    if (!info) return;
    const p = positionOf.get(t) ?? null;
    const m = markets.get(t);
    add(info, raw, p ? p.priceUsd : (m?.priceUsd ?? null), m?.change24hPct ?? null, tokenIn(t), p);
  });

  const valueUsd = holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0);
  for (const h of holdings) {
    h.allocationPct = h.valueUsd == null ? null : valueUsd > 0 ? roundPct((h.valueUsd / valueUsd) * 100) : 0;
  }
  holdings.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const shown = holdings.filter((h) => h.amount.raw !== "0");

  const sums = summarizePositions(positions);
  // A price that can't be read at all leaves its position out of the totals.
  if (sums.unrealizedPnlUsd == null) partial = true;
  const unrealized = positions.reduce((s, p) => s + (p.valuation.unrealizedPnlUsd ?? 0), 0);
  const totalPnl = sums.realizedPnlUsd + unrealized;
  const best = shown
    .filter((h) => h.unrealizedPnlPct != null)
    .reduce<PortfolioHolding | null>((b, h) => (b && b.unrealizedPnlPct! >= h.unrealizedPnlPct! ? b : h), null);

  return {
    wallet: chosen ? chosen.address : ALL,
    walletLabel: chosen ? chosen.label : "All wallets",
    wallets,
    positions,
    holdings: shown,
    totals: {
      valueUsd: roundUsd(valueUsd),
      dayChangeUsd: roundUsd(dayChange),
      dayChangePct: valueUsd - dayChange > 0 ? roundPct((dayChange / (valueUsd - dayChange)) * 100) : null,
      tokenCount: shown.length,
      investedUsd: roundUsd(sums.investedUsd),
      realizedPnlUsd: roundUsd(sums.realizedPnlUsd),
      unrealizedPnlUsd: roundUsd(unrealized),
      totalPnlUsd: roundUsd(totalPnl),
      totalPnlPct: sums.investedUsd > 0 ? roundPct((totalPnl / sums.investedUsd) * 100) : null,
      best: best ? { token: best.token, pnlPct: best.unrealizedPnlPct! } : null,
    },
    coverage: addresses.length ? coverage : "all",
    partial,
    at: new Date(),
  };
}

/** Tokens the user never traded are listed only with a real market (keeps airdropped scams out). */
function worthListing(address: string, m: MarketData | undefined): boolean {
  if (isPopularToken(address)) return true;
  return !!m && m.priceUsd != null && (m.liquidityUsd ?? 0) >= MIN_LISTED_LIQUIDITY_USD;
}

export async function portfolioSummary(userId: string, privyId: string, wallet: string): Promise<PortfolioSummary> {
  const v = await loadView(userId, privyId, wallet);
  return {
    chainId: BASE_CHAIN_ID,
    wallets: v.wallets,
    wallet: v.wallet,
    totals: v.totals,
    holdings: v.holdings,
    coverage: v.coverage,
    partial: v.partial,
    updatedAt: v.at.toISOString(),
  };
}

/* ------------------------------------------------------------------ history */

const HOUR_S = 3_600;
const DAY_S = 86_400;
const nowS = (d: Date) => Math.floor(d.getTime() / 1000);

/** Price points per position, covering `from` to now (last point: the current price). */
async function histories(v: View, from: Date): Promise<TokenHistory[]> {
  const active = v.positions.filter((p) => p.trades.length > 0);
  const series = await priceHistory(
    active.map((p) => ({ address: p.address, pool: p.pool, priceNow: p.priceUsd })),
    from,
  ).catch((err) => {
    console.warn("[portfolio] price history unavailable:", describeError(err));
    return new Map<string, PricePoint[]>();
  });
  return active.map((p) => ({
    decimals: p.token.decimals,
    trades: p.trades,
    prices: [...(series.get(p.address) ?? []), ...(p.priceUsd && p.priceUsd > 0 ? [[nowS(v.at), p.priceUsd] as const] : [])],
    keptRatio: p.keptRatio,
  }));
}

const RANGE_STEP: Record<Exclude<PortfolioRange, "ALL">, { span: number; step: number }> = {
  "24H": { span: DAY_S, step: HOUR_S },
  "7D": { span: 7 * DAY_S, step: 3 * HOUR_S },
  "30D": { span: 30 * DAY_S, step: 12 * HOUR_S },
  "90D": { span: 90 * DAY_S, step: DAY_S },
};

function firstTradeAt(v: View): number | null {
  let min: number | null = null;
  for (const p of v.positions) for (const t of p.trades) min = min == null ? nowS(t.at) : Math.min(min, nowS(t.at));
  return min;
}

export async function portfolioHistory(
  userId: string,
  privyId: string,
  wallet: string,
  range: PortfolioRange,
): Promise<PortfolioHistory> {
  const v = await loadView(userId, privyId, wallet);
  const now = nowS(v.at);
  const key = v.wallet === ALL ? ALL : v.wallet.toLowerCase();
  // This hour's value, recorded now if the hourly job hasn't yet (owner 2026-12-02: the chart was empty for
  // hours, and for good when the job can't run): the chart starts on the first visit.
  await recordThisHour(userId, key, v);
  const first = await prisma.portfolioSnapshot.findFirst({
    where: { userId, walletAddress: key },
    orderBy: { at: "asc" },
    select: { at: true },
  });

  let from: number;
  let step: number;
  if (range === "ALL") {
    const starts = [first ? nowS(first.at) : null, firstTradeAt(v)].filter((x): x is number => x != null);
    from = starts.length ? Math.min(...starts) : now - DAY_S;
    const span = Math.max(HOUR_S, now - from);
    step = span <= 2 * DAY_S ? HOUR_S : Math.max(HOUR_S, Math.ceil(span / 120 / HOUR_S) * HOUR_S);
  } else {
    from = now - RANGE_STEP[range].span;
    step = RANGE_STEP[range].step;
  }

  const rows = await prisma.portfolioSnapshot.findMany({
    where: { userId, walletAddress: key, at: { gte: new Date((from - 2 * DAY_S) * 1000) } },
    orderBy: { at: "asc" },
    select: { at: true, valueUsd: true, pnlUsd: true },
    take: 2_000,
  });

  const times: number[] = [];
  for (let t = from; t < now - step / 2; t += step) times.push(t);
  const pnl = pnlSeries(await histories(v, new Date(from * 1000)), times);

  const points = times.map((t, i) => {
    const s = snapshotAt(rows, t);
    // A fresh snapshot saw tokens being moved out; otherwise replay the trades.
    const fresh = s && t - nowS(s.at) <= Math.max(step, 2 * HOUR_S) ? s : null;
    return {
      t: new Date(t * 1000).toISOString(),
      valueUsd: s ? roundUsd(s.valueUsd) : null,
      pnlUsd: roundUsd(fresh?.pnlUsd ?? pnl[i]),
    };
  });
  // the hours recorded since the last point of the grid (up to a step of it), so a new chart doesn't wait
  // for the grid to reach them
  const lastGrid = times.length ? times[times.length - 1] : -Infinity;
  for (const r of rows.filter((x) => nowS(x.at) > lastGrid && nowS(x.at) < now).slice(-RECENT_POINTS)) {
    points.push({ t: r.at.toISOString(), valueUsd: roundUsd(r.valueUsd), pnlUsd: roundUsd(r.pnlUsd ?? v.totals.totalPnlUsd) });
  }
  points.push({ t: v.at.toISOString(), valueUsd: v.totals.valueUsd, pnlUsd: v.totals.totalPnlUsd });
  return {
    wallet: v.wallet,
    range,
    valueSince: first ? first.at.toISOString() : null,
    points,
  };
}

/* -------------------------------------------------------------- performance */

const PERIOD_S: Record<Exclude<PnlPeriod, "ALL">, number> = { "24H": DAY_S, "7D": 7 * DAY_S, "30D": 30 * DAY_S };
const SPARK_POINTS = 40;

export async function portfolioPerformance(
  userId: string,
  privyId: string,
  wallet: string,
  period: PnlPeriod,
): Promise<PortfolioPerformance> {
  const v = await loadView(userId, privyId, wallet);
  const now = nowS(v.at);
  const from = period === "ALL" ? null : now - PERIOD_S[period];
  const start = from ?? firstTradeAt(v) ?? now - DAY_S;
  const hist = await histories(v, new Date(start * 1000));
  const times = timeGrid(start, now, SPARK_POINTS);

  /** The shape of PnL gained since the period began, ending at the live value. */
  const spark = (tokens: TokenHistory[], live: number | null): number[] => {
    if (!tokens.length || live == null) return [];
    const series = pnlSeries(tokens, times);
    series[series.length - 1] = live;
    return sparkShape(series);
  };

  let sumPnl = 0;
  let sumBase = 0;
  let known = true;
  const tokens: TokenPerformance[] = v.positions.map((p, i) => {
    const val = p.valuation;
    const r =
      val.totalPnlUsd == null
        ? null
        : periodPnl(
            hist[i],
            { totalPnlUsd: val.totalPnlUsd, investedUsd: val.investedUsd },
            from,
            // The market's own 24h change is fresher than hourly candles.
            period === "24H" && p.priceUsd && p.change24hPct != null ? p.priceUsd / (1 + p.change24hPct / 100) : null,
          );
    if (r) {
      sumPnl += r.pnlUsd;
      sumBase += r.baseUsd;
    } else known = false;
    const pct = r ? percent(r.pnlUsd, r.baseUsd) : null;
    const exit = val.status === "open" ? p.priceUsd : val.avgExitPriceUsd;
    return {
      token: p.token,
      status: val.status,
      pnlUsd: r ? roundUsd(r.pnlUsd) : null,
      pnlPct: pct == null ? null : roundPct(pct),
      spark: spark([hist[i]], val.totalPnlUsd),
      entryPriceUsd: val.avgEntryPriceUsd == null ? null : roundPrice(val.avgEntryPriceUsd),
      exitPriceUsd: exit == null ? null : roundPrice(exit),
      valueUsd: val.currentValueUsd == null ? null : roundUsd(val.currentValueUsd),
      investedUsd: roundUsd(val.investedUsd),
    };
  });
  tokens.sort((a, b) =>
    a.status !== b.status ? (a.status === "open" ? -1 : 1) : (b.valueUsd ?? b.investedUsd) - (a.valueUsd ?? a.investedUsd),
  );

  const pct = known && tokens.length ? percent(sumPnl, sumBase) : null;
  return {
    wallet: v.wallet,
    walletLabel: v.walletLabel,
    period,
    portfolio: {
      pnlUsd: known ? roundUsd(sumPnl) : null,
      pnlPct: pct == null ? null : roundPct(pct),
      spark: spark(hist, known ? v.totals.totalPnlUsd : null),
      valueUsd: v.totals.valueUsd,
      tokenCount: v.totals.tokenCount,
    },
    tokens,
    updatedAt: v.at.toISOString(),
  };
}

/** The live position of one token in this view, for a share card. */
export async function positionInView(userId: string, privyId: string, wallet: string, token: string): Promise<ComputedPosition | null> {
  const v = await loadView(userId, privyId, wallet);
  return v.positions.find((p) => p.address === token.toLowerCase()) ?? null;
}

/* ---------------------------------------------------------------- snapshots */

/** Recorded hours after the chart's last grid point that are shown as points of their own. */
const RECENT_POINTS = 48;

/**
 * Saves this hour's value of the view being looked at, unless the hourly job (recordSnapshots) already did or
 * something couldn't be read. Never fails the page.
 */
async function recordThisHour(userId: string, key: string, v: View): Promise<void> {
  if (v.partial || !(v.totals.valueUsd > 0)) return;
  const at = startOfHour(v.at);
  try {
    await prisma.portfolioSnapshot.createMany({
      data: [{ userId, walletAddress: key, at, keep: snapshotKeep(at), valueUsd: v.totals.valueUsd, pnlUsd: v.totals.totalPnlUsd }],
      skipDuplicates: true,
    });
  } catch (err) {
    console.warn("[portfolio] snapshot on view failed:", describeError(err));
  }
}

/** Saves this hour's value of each wallet and of all of them, unless something couldn't be read. */
export async function recordSnapshots(userId: string, privyId: string): Promise<number> {
  const all = await loadView(userId, privyId, ALL);
  if (!all.wallets.length || all.partial) return 0;
  const at = startOfHour(all.at);
  const done = new Set(
    (await prisma.portfolioSnapshot.findMany({ where: { userId, at }, select: { walletAddress: true } })).map((r) => r.walletAddress),
  );
  const views = [{ key: ALL as string, view: all }];
  for (const w of all.wallets) {
    const key = w.address.toLowerCase();
    if (done.has(key)) continue;
    // With one wallet, "all" and that wallet are the same view.
    const view = all.wallets.length === 1 ? all : await loadView(userId, privyId, w.address);
    if (!view.partial) views.push({ key, view });
  }
  const data = views
    .filter((x) => !done.has(x.key))
    .map((x) => ({
      userId,
      walletAddress: x.key,
      at,
      keep: snapshotKeep(at),
      valueUsd: x.view.totals.valueUsd,
      pnlUsd: x.view.totals.totalPnlUsd,
    }));
  if (!data.length) return 0;
  return (await prisma.portfolioSnapshot.createMany({ data, skipDuplicates: true })).count;
}

/** Drops snapshots past their time: hourly after 8 days, six-hourly after 40. */
export async function pruneSnapshots(now = new Date()): Promise<number> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_S * 1000);
  const res = await prisma.portfolioSnapshot.deleteMany({
    where: {
      OR: [
        { keep: 1, at: { lt: before(8) } },
        { keep: 2, at: { lt: before(40) } },
      ],
    },
  });
  return res.count;
}

/** Users whose portfolio has something in it and no snapshot for this hour yet. */
export async function usersToSnapshot(at: Date, limit: number): Promise<{ userId: string; privyId: string }[]> {
  return prisma.$queryRaw<{ userId: string; privyId: string }[]>`
    SELECT DISTINCT w."userId", u."privyId"
    FROM wallets w
    JOIN users u ON u.id = w."userId"
    WHERE u."privyId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM portfolio_snapshots s
        WHERE s."userId" = w."userId" AND s."walletAddress" = 'all'
          AND s.at = (${at.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      )
      AND (
        EXISTS (SELECT 1 FROM trades t WHERE t."userId" = w."userId" AND t.status = 'CONFIRMED')
        OR EXISTS (SELECT 1 FROM portfolio_snapshots p WHERE p."userId" = w."userId" AND p."valueUsd" > 0)
      )
    LIMIT ${limit}`;
}
