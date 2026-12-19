/* eslint-disable @typescript-eslint/no-explicit-any */
import { POST as trendingPOST } from "@/app/api/trending/route";
import { POST as technicalAnalysisPOST } from "@/app/api/technical-analysis/route";
import { POST as generateReportPOST } from "@/app/api/generate-report/route";
import { searchBaseToken } from "./dexToken";

export { fetchBaseTokenSnapshot, searchBaseToken, type DexTokenSnapshot } from "./dexToken";
export { detectTopTokensIntent, fetchTopBaseTokens, type TopTokensIntent } from "./topTokens";
export { SECTOR_LABEL, classifyTokenSectors, type TokenSector } from "./tokenSectors";
export { tableRow } from "./tokenTable";

export type CryptoIndicatorType = "macd" | "rsi" | "cuphandle" | "all";

export type CryptoToolIntent =
  | {
      kind: "technical_report";
      rawTokenQuery: string;
      chainHint?: "base" | "all";
    }
  | {
      kind: "indicator";
      indicatorType: CryptoIndicatorType;
      rawTokenQuery: string;
      timeframe?: string;
      chainHint?: "base" | "all";
    };

export type ResolvedToken = {
  chainId: string; // "base"
  tokenAddress: string;
  symbol?: string;
  name?: string;
  logo?: string;
  marketCap?: number;
  liquidityUsd?: number;
};

export type TechnicalAnalysisResult = {
  indicatorType: CryptoIndicatorType;
  tokenAddress: string;
  timeframe: string;
  chartData: any;
  analysis: string;
};

export type TechnicalReportResult = {
  contractAddress: string;
  ticker: string;
  projectName?: string;
  chain?: string;
  report: string; // markdown
  tokenData?: any;
  tweets?: any;
  holderAnalytics?: any;
  securityAnalytics?: any;
  metadata?: any;
};

export function stripTickerPrefix(s: string) {
  return s.replace(/^\$/, "").trim();
}

function guessTimeframe(text: string): string | undefined {
  // Accept common formats used by the TA endpoint (useTechnicalAnalysis): 1m/5m/15m/1h/4h/D/W
  const m = text.match(/\b(1m|5m|15m|1h|4h|d|w)\b/i);
  if (!m) return undefined;
  const v = m[1].toLowerCase();
  if (v === "d") return "D";
  if (v === "w") return "W";
  return v;
}

function looksLikeEvmAddress(s: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(s.trim());
}

function extractAddressFromText(text: string): string | null {
  return text.match(/0x[a-fA-F0-9]{40}/)?.[0] ?? null;
}

/** True when a technical_report intent was triggered by an explicit mint/contract (not ticker/name heuristics). */
export function isAddressDrivenTechnicalIntent(
  intent: CryptoToolIntent | null,
): boolean {
  if (!intent || intent.kind !== "technical_report") return false;
  const q = intent.rawTokenQuery.trim();
  return looksLikeEvmAddress(q);
}

export function detectCryptoToolIntent(
  userText: string,
): CryptoToolIntent | null {
  const text = userText.trim();
  const lower = text.toLowerCase();
  const compact = text.replace(/\s+/g, " ").trim();

  const extractedAddress = extractAddressFromText(text);
  if (extractedAddress) {
    return {
      kind: "technical_report",
      rawTokenQuery: extractedAddress,
      chainHint: "all",
    };
  }

  // -----------------------------
  // 1️⃣ Address-only → FULL REPORT
  // -----------------------------
  if (looksLikeEvmAddress(text)) {
    return {
      kind: "technical_report",
      rawTokenQuery: text,
      chainHint: "all",
    };
  }

  // -----------------------------
  // 2️⃣ Extract token (prefer $TICKER)
  // -----------------------------
  const tickerMatch = text.match(/\$([A-Za-z0-9]{2,15})/);
  const rawTokenQuery = tickerMatch?.[1] ?? text;

  // -----------------------------
  // 3️⃣ Explicit indicator detection
  // -----------------------------
  const timeframe = guessTimeframe(text);

  if (/\bmacd\b/i.test(lower)) {
    return {
      kind: "indicator",
      indicatorType: "macd",
      rawTokenQuery,
      timeframe,
      chainHint: "all",
    };
  }

  if (/\brsi\b/i.test(lower) || /\boverbought\b|\boversold\b/i.test(lower)) {
    return {
      kind: "indicator",
      indicatorType: "rsi",
      rawTokenQuery,
      timeframe,
      chainHint: "all",
    };
  }

  if (/\bcup(\s|&|and)?handle\b/i.test(lower)) {
    return {
      kind: "indicator",
      indicatorType: "cuphandle",
      rawTokenQuery,
      timeframe,
      chainHint: "all",
    };
  }

  // -----------------------------
  // 4️⃣ Generic analysis → FULL REPORT
  // -----------------------------
  const genericAnalysis =
    /\b(analyze|analysis|analysis of|technical analysis|full report|deep dive|breakdown)\b/i.test(
      lower,
    );

  const looksLikePredictionMarketDeepDive =
    /\bprediction market\b/i.test(lower) ||
    /\/rexmarkets\/(polymarket|kalshi|limitless)\b/i.test(text) ||
    /https?:\/\/(?:[a-z0-9-]+\.)?raptorx\.trade\/rexmarkets\//i.test(text);

  if (genericAnalysis && !looksLikePredictionMarketDeepDive) {
    return {
      kind: "technical_report",
      rawTokenQuery,
      chainHint: "all",
    };
  }

  // -----------------------------
  // 5️⃣ Explicit report wording
  // -----------------------------
  if (
    /\b(full report|technical report|generate report|report for|report of)\b/i.test(
      lower,
    )
  ) {
    if (!looksLikePredictionMarketDeepDive) {
      return {
        kind: "technical_report",
        rawTokenQuery,
        chainHint: "all",
      };
    }
  }

  // -----------------------------
  // 6️⃣ Lone ticker → FULL REPORT
  // -----------------------------
  const loneToken = /^\$?[A-Za-z0-9]{2,15}$/.test(compact);

  if (loneToken) {
    return {
      kind: "technical_report",
      rawTokenQuery: stripTickerPrefix(compact),
      chainHint: "all",
    };
  }

  return null;
}

/** Upper-case words that are not tokens (or are majors Claw answers from knowledge, not Base pools). */
const NON_TOKEN_WORDS = new Set(
  (
    "A I AI AM PM OK US USA UK EU UN CEO CTO CFO ETF ETFS GDP CPI FED FOMC SEC CFTC IRS API FAQ NFT NFTS DEX CEX " +
    "TVL ATH ATL ROI APY APR IMO FYI TA RSI MACD EMA SMA MA DCA KYC AML LP LPS OTC P2P DAO DAOS DEFI CEFI " +
    "UTC EST PST USD EUR GBP JPY CNY BTC ETH SOL XRP BNB WBTC USDT USDC DAI BASE L1 L2 EVM TPS FUD FOMO " +
    "HODL WAGMI NGMI GM GN LFG DYOR IPO M&A AND OR THE IS IT TO OF IN ON FOR WHAT WHY HOW WHO WHEN NBA NFL " +
    "MLB NHL UFC FIFA NCAA MVP PDF CSV URL TV PC MAX MIN YES NO"
  ).split(/\s+/),
);

/**
 * The token a question is about, for the live snapshot and the Exchange panel: an 0x address,
 * a $TICKER, "<word> token/coin", or a standalone upper-case ticker (VVV, AERO, BRETT).
 * `strong` is false for the upper-case guess, which callers only act on for crypto questions.
 */
export function detectTokenMention(
  userText: string,
): { query: string; strong: boolean } | null {
  const text = userText.trim();
  if (!text) return null;
  const addr = extractAddressFromText(text);
  if (addr) return { query: addr, strong: true };
  const dollar = text.match(/\$([A-Za-z][A-Za-z0-9]{1,14})\b/);
  if (dollar) return { query: dollar[1], strong: true };
  const named = text.match(/\b([A-Za-z][A-Za-z0-9]{1,20})\s+(?:token|coin|memecoin)\b/i);
  if (
    named &&
    !NON_TOKEN_WORDS.has(named[1].toUpperCase()) &&
    !/^(the|a|an|this|that|base|which|what|new|any|my|your|our|their|its|meme|ai|good|best|top|native|governance|utility|erc20|stable|gas|reward|rewards|security|wrapped|launch|bridged|social|music|gaming|agent|fan|one|each|every|same|first|next|other|another|own|cheap|trending|hot|real|fake|scam)$/i.test(named[1])
  ) {
    return { query: named[1], strong: true };
  }
  const caps = text.match(/\b[A-Z][A-Z0-9]{1,9}\b/g) ?? [];
  const ticker = caps.find((w) => /[A-Z]{2}/.test(w) && !NON_TOKEN_WORDS.has(w));
  if (ticker) return { query: ticker, strong: false };
  return null;
}

export async function resolveTokenFromQuery(opts: {
  baseUrl: string;
  rawTokenQuery: string;
  chainHint?: "base" | "all";
}): Promise<ResolvedToken | null> {
  const chain = "base";
  const qRaw = stripTickerPrefix(opts.rawTokenQuery);

  // If address-like, resolve by address
  const maybeAddr = qRaw.trim();
  const isAddr = looksLikeEvmAddress(maybeAddr);
  const search_type = isAddr ? "address" : "ticker";
  const search_query = maybeAddr;

  // IMPORTANT:
  // Don't call `${baseUrl}/api/...` from server-side tools in Vercel-protected deployments,
  // because Deployment Protection can 401 those self-calls (no auth cookies).
  // Instead, invoke the Next route handlers in-process.
  const req = new Request("http://internal/api/trending", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chain,
      limit: 10,
      offset: 0,
      include_creation: false,
      verified_only: false,
      search_query,
      search_type,
    }),
  });
  const res = await trendingPOST(req as any).catch(() => null);
  const json: any = res?.ok ? await res.json().catch(() => ({})) : {};
  const items: any[] = Array.isArray(json?.items) ? json.items : [];

  const best = items[0];
  const tokenAddress = String(best?.tokenAddress || "").trim();
  const chainId = String(best?.chainId || best?.chain || "").trim();
  if (!tokenAddress || !chainId) {
    const dex = await searchBaseToken(search_query);
    if (!dex) return null;
    return {
      chainId: dex.chainId,
      tokenAddress: dex.tokenAddress,
      symbol: dex.symbol || undefined,
      name: dex.name || undefined,
      logo: dex.logo,
      marketCap: dex.marketCap,
      liquidityUsd: dex.liquidityUsd,
    };
  }

  return {
    chainId,
    tokenAddress,
    symbol: best?.symbol ?? undefined,
    name: best?.name ?? undefined,
    logo: best?.logo ?? undefined,
    marketCap: typeof best?.marketCap === "number" ? best.marketCap : undefined,
    liquidityUsd:
      typeof best?.liquidityUsd === "number" ? best.liquidityUsd : undefined,
  };
}

async function parseTechnicalAnalysisSse(
  res: Response,
): Promise<TechnicalAnalysisResult> {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let analysisText = "";
  let chartData: any = null;
  let meta: any = null;

  if (!reader) {
    throw new Error("Missing response stream");
  }

  let firstChunk = true;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });

    if (firstChunk) {
      // first chunk may contain: "data: {json}\n\n" followed by analysis text
      const jsonMatch = chunk.match(/^data: (.+)$/m);
      if (jsonMatch?.[1]) {
        try {
          meta = JSON.parse(jsonMatch[1]);
          chartData = meta?.chartData ?? null;
        } catch {
          // ignore
        }
      }
      const idx = chunk.indexOf("\n\n");
      if (idx >= 0) {
        analysisText += chunk.substring(idx + 2);
      } else {
        analysisText += chunk;
      }
      firstChunk = false;
    } else {
      analysisText += chunk;
    }
  }

  return {
    indicatorType: meta?.indicatorType ?? meta?.indicator ?? "all",
    tokenAddress: meta?.tokenAddress ?? meta?.tokenAddress ?? "",
    timeframe: meta?.timeframe ?? "15m",
    chartData: chartData || {},
    analysis: analysisText,
  };
}

export async function fetchTechnicalAnalysis(opts: {
  baseUrl: string;
  userId: string;
  indicatorType: CryptoIndicatorType;
  tokenAddress: string;
  timeframe?: string;
}): Promise<TechnicalAnalysisResult> {
  const req = new Request("http://internal/api/technical-analysis", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      indicatorType: opts.indicatorType,
      tokenAddress: opts.tokenAddress,
      timeframe: opts.timeframe || "15m",
      userId: opts.userId,
    }),
  });
  const res = await technicalAnalysisPOST(req as any);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Technical analysis failed (${res.status})`);
  }
  return parseTechnicalAnalysisSse(res);
}

export async function fetchTechnicalReport(opts: {
  baseUrl: string;
  userId: string;
  contractAddress: string;
  ticker: string;
  projectName?: string;
  forceRefresh?: boolean;
  /** Matches generate-report body `chain` ("base"). */
  chain?: string;
}): Promise<TechnicalReportResult> {
  const req = new Request("http://internal/api/generate-report", {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-id": opts.userId },
    body: JSON.stringify({
      contractAddress: opts.contractAddress,
      ticker: opts.ticker,
      projectName: opts.projectName,
      forceRefresh: opts.forceRefresh ?? false,
      ...(opts.chain ? { chain: opts.chain } : {}),
    }),
  });
  const res = await generateReportPOST(req as any);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Generate report failed (${res.status})`);
  }
  const meta = json?.metadata as any;
  return {
    contractAddress: meta?.contractAddress ?? opts.contractAddress,
    ticker: meta?.ticker ?? opts.ticker,
    projectName: meta?.projectName ?? opts.projectName,
    chain: meta?.chain,
    report: json?.report || "",
    tokenData: json?.tokenData,
    tweets: json?.tweets,
    holderAnalytics: json?.holderAnalytics,
    securityAnalytics: json?.securityAnalytics,
    metadata: json?.metadata,
  };
}

/** Same as /api/generate-report with `stream: true` — streams DeepSeek tokens via SSE (RexScreener-compatible). */
export async function fetchTechnicalReportStream(opts: {
  userId: string;
  contractAddress: string;
  ticker: string;
  projectName?: string;
  forceRefresh?: boolean;
  /** Optional chain hint (e.g. base) forwarded to generate-report. */
  explicitChain?: string;
  onToken: (text: string) => void;
}): Promise<TechnicalReportResult> {
  const req = new Request("http://internal/api/generate-report", {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-id": opts.userId },
    body: JSON.stringify({
      contractAddress: opts.contractAddress,
      ticker: opts.ticker,
      projectName: opts.projectName,
      forceRefresh: opts.forceRefresh ?? false,
      stream: true,
      ...(opts.explicitChain ? { chain: opts.explicitChain } : {}),
    }),
  });
  const res = await generateReportPOST(req as any);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any)?.error || `Generate report failed (${res.status})`);
  }
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("Generate report stream missing body");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload: any = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const block of parts) {
      const line = block.trim();
      if (!line.startsWith("data: ")) continue;
      let data: {
        type?: string;
        text?: string;
        message?: string;
        report?: string;
        metadata?: any;
        tokenData?: any;
        tweets?: any;
        holderAnalytics?: any;
        securityAnalytics?: any;
      };
      try {
        data = JSON.parse(line.slice(6));
      } catch {
        continue;
      }
      if (data.type === "token" && data.text) opts.onToken(data.text);
      if (data.type === "done") donePayload = data;
      if (data.type === "error") {
        throw new Error(data.message || "Report stream error");
      }
    }
  }

  if (!donePayload) {
    throw new Error("Report stream ended unexpectedly");
  }
  const meta = donePayload.metadata as any;
  return {
    contractAddress: meta?.contractAddress ?? opts.contractAddress,
    ticker: meta?.ticker ?? opts.ticker,
    projectName: meta?.projectName ?? opts.projectName,
    chain: meta?.chain,
    report: String(donePayload.report || ""),
    tokenData: donePayload.tokenData,
    tweets: donePayload.tweets,
    holderAnalytics: donePayload.holderAnalytics,
    securityAnalytics: donePayload.securityAnalytics,
    metadata: donePayload.metadata,
  };
}

export async function getCryptoToolOutputsForQuery(opts: {
  baseUrl: string;
  userId: string;
  userText: string;
  forceRefresh?: boolean;
  /** Resolution and reports stay on Base. */
  forcedUiCryptoChain?: "base";
  /** When set, full reports stream tokens (e.g. Claw NDJSON reportDelta) instead of blocking on JSON. */
  onTechnicalReportToken?: (text: string) => void;
}): Promise<
  | { kind: "none" }
  | { kind: "needs_token"; reason: string }
  | {
      kind: "indicator";
      intent: CryptoToolIntent & { kind: "indicator" };
      token: ResolvedToken;
      analysis: TechnicalAnalysisResult;
    }
  | {
      kind: "technical_report";
      intent: CryptoToolIntent & { kind: "technical_report" };
      token: ResolvedToken;
      report: TechnicalReportResult;
    }
> {
  const intent = detectCryptoToolIntent(opts.userText);
  if (!intent) return { kind: "none" };

  const token = await resolveTokenFromQuery({
    baseUrl: opts.baseUrl,
    rawTokenQuery: intent.rawTokenQuery,
    chainHint: "base",
  });

  if (!token) {
    return {
      kind: "needs_token",
      reason:
        "I couldn’t resolve the token. I cover Base tokens: send the token’s 0x contract address on Base, or a clearer ticker (e.g. $VVV, $AERO).",
    };
  }

  if (intent.kind === "technical_report") {
    const ticker = (
      token.symbol ||
      stripTickerPrefix(intent.rawTokenQuery) ||
      ""
    ).toString();
    const report = opts.onTechnicalReportToken
      ? await fetchTechnicalReportStream({
          userId: opts.userId,
          contractAddress: token.tokenAddress,
          ticker,
          projectName: token.name,
          forceRefresh: opts.forceRefresh ?? false,
          explicitChain: "base",
          onToken: opts.onTechnicalReportToken,
        })
      : await fetchTechnicalReport({
          baseUrl: opts.baseUrl,
          userId: opts.userId,
          contractAddress: token.tokenAddress,
          ticker,
          projectName: token.name,
          forceRefresh: opts.forceRefresh ?? false,
          chain: "base",
        });
    // Align Claw embed with cached Rex report (correct ticker/chain after contract-only DB hit).
    const displayToken = {
      ...token,
      tokenAddress: report.contractAddress || token.tokenAddress,
      chainId: report.chain || token.chainId,
      symbol: report.ticker || token.symbol,
      name: report.projectName ?? token.name,
    };
    return {
      kind: "technical_report",
      intent,
      token: displayToken,
      report,
    };
  }

  const analysis = await fetchTechnicalAnalysis({
    baseUrl: opts.baseUrl,
    userId: opts.userId,
    indicatorType: intent.indicatorType,
    tokenAddress: token.tokenAddress,
    timeframe: intent.timeframe || "15m",
  });
  return { kind: "indicator", intent, token, analysis };
}

export async function runCryptoToolAgent(_opts: {
  baseUrl: string;
  userId: string;
  userText: string;
  forceRefresh?: boolean;
  forcedUiCryptoChain?: "base";
  onTechnicalReportToken?: (text: string) => void;
}) {
  // For now we use deterministic keyword routing via detectCryptoToolIntent().
  // This keeps behavior stable and aligns with the UX of your existing buttons.
  return getCryptoToolOutputsForQuery({
    baseUrl: _opts.baseUrl,
    userId: _opts.userId,
    userText: _opts.userText,
    forceRefresh: _opts.forceRefresh ?? false,
    forcedUiCryptoChain: _opts.forcedUiCryptoChain,
    onTechnicalReportToken: _opts.onTechnicalReportToken,
  });
}
