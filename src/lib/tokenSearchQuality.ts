/**
 * Token search shows the real coins, not their copies (owner, 2026-12-08: "When we search for Bitcoin … the fake
 * Bitcoins are shown first, whereas CBBTC is the main Bitcoin and that should be shown first … This should be done
 * for all coins because there are many fake versions and only the real versions should show").
 *
 * Read from the market itself, because copies of a coin look like it in everything but money (live Base search
 * results, 8 Dec): the AERO copies have $0 of liquidity next to the real AERO's $20M, "BTC · Bitcoin Base" has
 * $7k and $35 of daily volume against cbBTC's $77M and $475M.
 * - Dust: under MIN_LIQUIDITY_USD of liquidity there is no market to trade (and no real coin).
 * - Copies: next to the main token of a ticker (the one with the most liquidity), another token with that ticker
 *   and under 2% of its liquidity is a copy.
 * - Bitcoin, Ether and the dollar coins: a token that calls itself one of them must trade at its price. cbBTC,
 *   WBTC and LBTC all trade near BTC; "Bitcoin on Base" at $0.03 is not Bitcoin. Their main Base token
 *   (cbBTC, WETH, USDC) comes first, and the search adds it when the text missed it ("bitcoin" doesn't match
 *   cbBTC's name).
 * Pasting a contract address skips all of this: that token always shows. Used by POST /api/trending (ticker
 * search) and the search boxes' ordering (components/ui/layout/tokenSearch.tsx).
 */

export type SearchRow = {
  tokenAddress?: string | null;
  symbol?: string | null;
  name?: string | null;
  usdPrice?: number | null;
  liquidityUsd?: number | null;
  totalVolume?: { "24h"?: number | null } | null;
};

/** Less liquidity than this: no market (a $10 buy would move the price by 2% or more). */
export const MIN_LIQUIDITY_USD = 1_000;
/** No liquidity figure: a token still shows with this much daily volume. */
const NO_LIQUIDITY_FIGURE_MIN_VOLUME_USD = 10_000;
/** Same ticker, under this share of the main token's liquidity: a copy. */
export const COPY_LIQUIDITY_SHARE = 0.02;
/** A token that calls itself BTC, ETH or a dollar coin, with no price to check it against, needs this much. */
const MAJOR_UNCHECKED_MIN_LIQUIDITY_USD = 250_000;

export type MajorCoin = {
  id: "btc" | "eth" | "usdc" | "usdt";
  /** Searches that mean this coin. */
  query: RegExp;
  /** Tickers that claim to be it. */
  symbol: RegExp;
  /** Names that claim to be it (lower case, single spaces). */
  name: RegExp;
  /** Its main token on Base (lower case), listed first. */
  canonical?: string;
  /** How far from its price a real one trades (share). */
  band: number;
  /** A fixed price to check against (dollar coins). */
  price?: number;
};

export const MAJOR_COINS: MajorCoin[] = [
  {
    id: "btc",
    query: /^(btc|bitcoin|wbtc|cbbtc|xbt|wrapped bitcoin)$/,
    symbol: /^(btc|wbtc|cbbtc|btcb|btc\.b|xbt)$/,
    name: /^(coinbase )?(wrapped |bridged )?(bitcoin|btc)( on base| base)?$/,
    canonical: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf",
    band: 0.1,
  },
  {
    id: "eth",
    query: /^(eth|ether|ethereum|weth|wrapped ether)$/,
    symbol: /^(eth|weth)$/,
    name: /^(wrapped )?(ether|ethereum|eth)( on base| base)?$/,
    canonical: "0x4200000000000000000000000000000000000006",
    band: 0.1,
  },
  {
    id: "usdc",
    query: /^(usdc|usd coin)$/,
    symbol: /^(usdc|usdbc)$/,
    name: /^(usd coin|usdc|bridged usdc( \(base\))?)$/,
    canonical: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    band: 0.05,
    price: 1,
  },
  {
    id: "usdt",
    query: /^(usdt|tether)$/,
    symbol: /^usdt$/,
    name: /^(tether( usd)?|usdt)$/,
    band: 0.05,
    price: 1,
  },
];

const tidy = (s?: string | null) =>
  String(s ?? "")
    .trim()
    .replace(/^\$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
const addr = (r: SearchRow) => String(r.tokenAddress ?? "").trim().toLowerCase();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const liquidityOf = (r: SearchRow) => num(r.liquidityUsd);
const volumeOf = (r: SearchRow) => num(r.totalVolume?.["24h"]) ?? 0;
/** A ticker's key: "$Aero " and "AERO" are the same ticker. */
const tickerKey = (r: SearchRow) => tidy(r.symbol).replace(/[^a-z0-9]/g, "");

/** The big coin a search means ("bitcoin", "BTC", "$eth"), if any. */
export function majorForQuery(query: string): MajorCoin | null {
  const q = tidy(query);
  return MAJOR_COINS.find((m) => m.query.test(q)) ?? null;
}

const isCanonical = (r: SearchRow) => {
  const a = addr(r);
  return !!a && MAJOR_COINS.some((m) => m.canonical === a);
};

/** The big coin a token calls itself (by ticker or name), if any. */
function claimedMajor(r: SearchRow): MajorCoin | null {
  const sym = tidy(r.symbol);
  const name = tidy(r.name);
  return MAJOR_COINS.find((m) => m.symbol.test(sym) || m.name.test(name)) ?? null;
}

/**
 * The search rows that are real coins, in their order. `refPrices`: a big coin's price from elsewhere (otherwise
 * read from its main token in the rows, or its fixed price).
 */
export function realSearchTokens<T extends SearchRow>(
  rows: T[],
  refPrices: Partial<Record<MajorCoin["id"], number>> = {},
): T[] {
  // dust
  const live = rows.filter((r) => {
    if (isCanonical(r)) return true;
    const liq = liquidityOf(r);
    return liq == null ? volumeOf(r) >= NO_LIQUIDITY_FIGURE_MIN_VOLUME_USD : liq >= MIN_LIQUIDITY_USD;
  });

  // tokens that call themselves Bitcoin, Ether or a dollar coin trade at its price
  const refOf = (m: MajorCoin): number | null => {
    const given = num(refPrices[m.id]);
    if (given && given > 0) return given;
    const main = m.canonical ? live.find((r) => addr(r) === m.canonical) : undefined;
    const p = num(main?.usdPrice);
    if (p && p > 0) return p;
    return m.price ?? null;
  };
  const honest = live.filter((r) => {
    if (isCanonical(r)) return true;
    const m = claimedMajor(r);
    if (!m) return true;
    const ref = refOf(m);
    const price = num(r.usdPrice);
    if (ref == null) return (liquidityOf(r) ?? 0) >= MAJOR_UNCHECKED_MIN_LIQUIDITY_USD;
    return price != null && price > 0 && Math.abs(price / ref - 1) <= m.band;
  });

  // copies of a ticker next to its main token
  const mainLiquidity = new Map<string, number>();
  for (const r of honest) {
    const k = tickerKey(r);
    if (!k) continue;
    mainLiquidity.set(k, Math.max(mainLiquidity.get(k) ?? 0, liquidityOf(r) ?? 0));
  }
  return honest.filter((r) => {
    if (isCanonical(r)) return true;
    const k = tickerKey(r);
    const top = k ? mainLiquidity.get(k) ?? 0 : 0;
    if (!(top > 0)) return true;
    const liq = liquidityOf(r);
    return liq == null || liq >= top * COPY_LIQUIDITY_SHARE;
  });
}

/**
 * Search order, for rows that went through realSearchTokens: when the search means a big coin, its main token
 * first ("btc" → cbBTC) and its other real versions next (WBTC); then an exact ticker; then by 24h volume.
 */
export function searchOrder<T extends SearchRow>(rows: T[], query: string): T[] {
  const q = tidy(query);
  const major = majorForQuery(query);
  const rank = (r: SearchRow) => {
    if (major?.canonical && addr(r) === major.canonical) return 0;
    if (major && claimedMajor(r)?.id === major.id) return 1;
    return tidy(r.symbol) === q ? 2 : 3;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b) || volumeOf(b) - volumeOf(a));
}
