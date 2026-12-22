/**
 * Drop impersonators and dust listings from the default RexScreener trending
 * table. Search is left alone so users can still look a ticker up.
 */

const BRAND_TICKERS = new Set([
  "AAPL",
  "ABNB",
  "ADBE",
  "AMD",
  "AMZN",
  "ANTHROPIC",
  "ANTHROPICAI",
  "AVGO",
  "BA",
  "BABA",
  "BRK",
  "BRKB",
  "COIN",
  "CRM",
  "CSCO",
  "DIS",
  "GME",
  "GOOG",
  "GOOGL",
  "GOOGLE",
  "HOOD",
  "IBM",
  "INTC",
  "JNJ",
  "JPM",
  "JUSDC",
  "JUSDT",
  "LCID",
  "MA",
  "META",
  "MSFT",
  "MSTR",
  "NFLX",
  "NIO",
  "NKE",
  "NVDA",
  "ORCL",
  "PLTR",
  "PYPL",
  "QCOM",
  "QQQ",
  "RIVN",
  "SHOP",
  "SNDK",
  "SNIDK",
  "SNOW",
  "SPY",
  "SQ",
  "TSLA",
  "TXN",
  "UBER",
  "UNH",
  "V",
  "VOO",
  "WMT",
  "XOM",
  "CLAUDE",
  "CHATGPT",
  "OPENAI",
  "GEMINI",
]);

const BRAND_NAME_RE =
  /\b(nvidia|robinhood|sandisk(?:\s+corporation)?|tesla(?:\s+inc)?|apple\s+inc|microsoft|amazon(?:\.com)?|alphabet\s+inc|meta\s+platforms|openai|chatgpt|claude(?:\s+ai)?|anthropic(?:\s*ai)?|google(?:\s+llc)?|jupiter\s+lend\s+usdc|jupiter\s+lend\s+usdt)\b/i;

/** Dust / broken-price rows (e.g. $0.03 mcap) do not belong on Market Overview. */
const MIN_TRENDING_MARKET_CAP_USD = 1_000;

function normalizeTicker(raw?: string | null): string {
  return String(raw || "")
    .replace(/^\$/, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
}

function tickerLooksLikeBrand(symbol?: string | null): boolean {
  const ticker = normalizeTicker(symbol);
  if (!ticker) return false;
  if (BRAND_TICKERS.has(ticker)) return true;
  // xStocks / wrapped tickers: xNVDA, NVDAX, NVDAXSTOCK
  if (ticker.startsWith("X") && BRAND_TICKERS.has(ticker.slice(1))) return true;
  if (ticker.endsWith("X") && BRAND_TICKERS.has(ticker.slice(0, -1))) return true;
  return false;
}

export function isBrandImpersonator(token: {
  symbol?: string | null;
  name?: string | null;
}): boolean {
  if (tickerLooksLikeBrand(token.symbol)) return true;
  return BRAND_NAME_RE.test(String(token.name || ""));
}

/** Absurd FDV with almost no liquidity — typical of copycat listings. */
export function passesLiquiditySanity(token: {
  marketCap?: number | null;
  liquidityUsd?: number | null;
}): boolean {
  const mc = Number(token.marketCap);
  const liq = Number(token.liquidityUsd);
  if (!Number.isFinite(mc) || !(mc > 0)) return true;
  if (mc < MIN_TRENDING_MARKET_CAP_USD) return false;
  const liquidity = Number.isFinite(liq) ? liq : 0;
  if (mc >= 1e12 && liquidity < 5000) return false;
  if (mc >= 1e9 && liquidity < 200 && mc / Math.max(liquidity, 1e-12) > 5e7) {
    return false;
  }
  if (mc > 5e7 && liquidity > 0 && liquidity < 40) return false;
  return true;
}

/** Native ETH rows get their market cap later (withNativeMarketCap), after this filter. */
const NATIVE_ETH = new Set([
  "0x0000000000000000000000000000000000000000",
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
]);

export function shouldKeepTrendingToken(token: {
  chainId?: string | null;
  tokenAddress?: string | null;
  symbol?: string | null;
  name?: string | null;
  marketCap?: number | null;
  liquidityUsd?: number | null;
}): boolean {
  if (isBrandImpersonator(token)) return false;
  // No market cap ($0 / unknown): fake copies with wash-traded volume (owner, 2026-12-22: the ELSA rows)
  const mc = Number(token.marketCap);
  const native = NATIVE_ETH.has(String(token.tokenAddress ?? "").toLowerCase());
  if (!native && (!Number.isFinite(mc) || mc <= 0)) return false;
  return passesLiquiditySanity(token);
}
