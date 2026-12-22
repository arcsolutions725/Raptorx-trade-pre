import type { TrendingToken } from "@/hooks/useTrendingTokens";

/** Row has live market fields from Birdeye overview (not a registry stub). */
export function isRichScreenerRow(row?: TrendingToken | null): boolean {
  if (!row) return false;
  const price = row.usdPrice;
  const mc = row.marketCap;
  const liq = row.liquidityUsd;
  const vol = row.totalVolume?.["24h"];
  return (
    (typeof price === "number" && Number.isFinite(price) && price > 0) ||
    (typeof mc === "number" && Number.isFinite(mc) && mc > 0) ||
    (typeof liq === "number" && Number.isFinite(liq) && liq > 0) ||
    (typeof vol === "number" && Number.isFinite(vol) && vol > 0)
  );
}

function screenerRowKey(tokenAddress?: string): string | null {
  const addr = tokenAddress?.trim();
  if (!addr) return null;
  return addr.startsWith("0x") ? addr.toLowerCase() : addr;
}

/**
 * Prefer fresh rich rows; when a refetch returns a stub (rate limit / transient Birdeye miss),
 * keep the last known market metadata for that address.
 */
export function mergeRichScreenerRow(
  incoming: TrendingToken,
  previous?: TrendingToken,
): TrendingToken {
  if (!previous || !isRichScreenerRow(previous)) return incoming;
  if (isRichScreenerRow(incoming)) {
    // Dex overlay can make a Birdeye-stub "rich" (mcap/price) without a logo.
    // Keep the last known icon so Golden/Pump images don't blink off on refetch.
    return {
      ...incoming,
      logo: incoming.logo || previous.logo,
      name: incoming.name ?? previous.name,
      symbol: incoming.symbol ?? previous.symbol,
    };
  }

  return {
    ...previous,
    ...incoming,
    chainId: incoming.chainId ?? previous.chainId,
    tokenAddress: incoming.tokenAddress ?? previous.tokenAddress,
    name: incoming.name ?? previous.name,
    symbol: incoming.symbol ?? previous.symbol,
    logo: incoming.logo ?? previous.logo,
    decimals: incoming.decimals ?? previous.decimals,
    usdPrice: incoming.usdPrice ?? previous.usdPrice,
    marketCap: incoming.marketCap ?? previous.marketCap,
    liquidityUsd: incoming.liquidityUsd ?? previous.liquidityUsd,
    createdAt: incoming.createdAt ?? previous.createdAt,
    lastTradeUnixTime: incoming.lastTradeUnixTime ?? previous.lastTradeUnixTime,
    pricePercentChange:
      incoming.pricePercentChange?.["24h"] != null
        ? incoming.pricePercentChange
        : previous.pricePercentChange,
    volumePercentChange:
      incoming.volumePercentChange?.["24h"] != null
        ? incoming.volumePercentChange
        : previous.volumePercentChange,
    totalVolume:
      incoming.totalVolume?.["24h"] != null
        ? incoming.totalVolume
        : previous.totalVolume,
    _rank: incoming._rank ?? previous._rank,
  };
}

function filled(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s || undefined;
}

function hideBirdeyeMarketFields<
  T extends {
    marketCap?: number;
    usdPrice?: number;
    pairAddress?: string;
  },
>(row: T): T {
  // pairAddress means this row is already Dex-sourced (overlay or Robinhood).
  if (row.pairAddress) return row;
  return { ...row, marketCap: undefined, usdPrice: undefined };
}

/**
 * Overlay Dex mcap/price/pair from `/api/trending/market`.
 * Until the overlay is ready, Birdeye mcap/price are stripped so the table
 * never flashes numbers that disagree with the DexScreener chart.
 */
export function mergeScreenerTokenMarket<
  T extends {
    tokenAddress?: string;
    marketCap?: number;
    usdPrice?: number;
    pairAddress?: string;
    quoteSymbol?: string;
    name?: string;
    symbol?: string;
    dexWindows?: unknown;
    dexId?: string;
  },
>(rows: T[], overlay: T[] | undefined, overlayReady = false): T[] {
  if (!overlayReady) return rows.map(hideBirdeyeMarketFields);
  if (!overlay?.length) return rows.map(hideBirdeyeMarketFields);

  const byAddr = new Map<string, T>();
  for (const it of overlay) {
    const k = String(it?.tokenAddress ?? "").toLowerCase();
    if (k) byAddr.set(k, it);
  }
  if (!byAddr.size) return rows.map(hideBirdeyeMarketFields);

  return rows.map((row) => {
    const o = byAddr.get(String(row.tokenAddress ?? "").toLowerCase());
    if (!o) return hideBirdeyeMarketFields(row);
    return {
      ...row,
      marketCap: o.marketCap,
      usdPrice: o.usdPrice,
      pairAddress: o.pairAddress ?? row.pairAddress,
      quoteSymbol: o.quoteSymbol ?? row.quoteSymbol,
      name: filled(row.name) ?? filled(o.name),
      symbol: filled(row.symbol) ?? filled(o.symbol),
      // the pair's 5m / 1h / 6h / 24h figures (RexScreener timeframes) and its dex
      dexWindows: o.dexWindows ?? row.dexWindows,
      dexId: o.dexId ?? row.dexId,
    };
  });
}

/**
 * The main list without the rows DexScreener gave no market cap (fake copies that show "—" / $0).
 * When no row has one, DexScreener didn't answer: the list stays as it is.
 */
export function withoutZeroMarketCap<T extends { marketCap?: number }>(
  rows: T[],
  overlayAnswered: boolean,
): T[] {
  if (!overlayAnswered) return rows;
  const priced = rows.filter(
    (r) => typeof r.marketCap === "number" && Number.isFinite(r.marketCap) && r.marketCap > 0,
  );
  return priced.length ? priced : rows;
}

export function applyScreenerRowRichCache(
  incoming: TrendingToken[],
  cache: Map<string, TrendingToken>,
): TrendingToken[] {
  return incoming.map((row) => {
    const key = screenerRowKey(row.tokenAddress);
    if (!key) return row;
    const prev = cache.get(key);
    const merged = mergeRichScreenerRow(row, prev);
    cache.set(key, merged);
    return merged;
  });
}
