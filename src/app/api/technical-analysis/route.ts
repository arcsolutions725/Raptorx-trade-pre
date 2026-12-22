/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * POST /api/technical-analysis { indicatorType: macd|rsi|cuphandle|all, tokenAddress, timeframe, userId }
 * The Technical Report (and Claw's indicator answers): RSI, MACD and cup-and-handle computed from the token's
 * real candles (lib/tokenCandles: Birdeye, else the pool's from GeckoTerminal), with DexScreener's live
 * numbers, the best X posts and web news, written up by DeepSeek.
 * Answers SSE-style: one `data: {chartData…}` line, then the analysis text streamed.
 */
import { NextRequest, NextResponse } from "next/server";
import { getDeepseekClient } from "@/lib/ai/deepseekClient";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { getTokenCandles, type CandleType } from "@/lib/tokenCandles";
import { analyzeCandles, type CandleAnalysis } from "@/lib/ai/indicators";
import { loadTokenLiveContext, formatTokenLiveContext, LIVE_SOURCES_RULES } from "@/lib/ai/liveContext";
import { REPORT_STYLE_RULES } from "@/lib/reportStyle";

type IndicatorType = "macd" | "rsi" | "cuphandle" | "all";

const rateLimitMap = new Map<string, { count: number; timestamp: number }>();
const RATE_LIMIT = 10; // requests per minute
const RATE_WINDOW = 60 * 1000;

function checkRate(userId: string): boolean {
  const now = Date.now();
  const d = rateLimitMap.get(userId) || { count: 0, timestamp: now };
  if (now - d.timestamp > RATE_WINDOW) {
    d.count = 0;
    d.timestamp = now;
  }
  if (d.count >= RATE_LIMIT) return false;
  d.count += 1;
  rateLimitMap.set(userId, d);
  return true;
}

/** The UI's timeframes as candle sizes; W reads daily candles (a weekly series is too short for MACD). */
const CANDLE_FOR: Record<string, CandleType> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1h": "1H",
  "4h": "4H",
  D: "1D",
  W: "1D",
};
/** Fewer candles than this and MACD (26 + 9) isn't meaningful. */
const MIN_CANDLES = 35;

const fmtTime = (t?: number) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "n/a");

function indicatorBlock(indicator: IndicatorType, a: CandleAnalysis, timeframe: string): string {
  const lines: string[] = [
    `## Price structure (${a.candles} ${timeframe} candles, ${fmtTime(a.from)} to ${fmtTime(a.to)})`,
    `- Last close: ${a.price} | Window high: ${a.high} | Window low: ${a.low} | Change over the window: ${a.changeOverWindowPct}%`,
    `- SMA20: ${a.sma20 ?? "n/a"} | SMA50: ${a.sma50 ?? "n/a"}`,
    `- Nearest resistance: ${a.resistance.join(", ") || "none above price in the window"}`,
    `- Nearest support: ${a.support.join(", ") || "none below price in the window"}`,
    `- Volume over the last 10 candles vs the 10 before: ${a.cuphandle.priceAction.volume}`,
  ];
  if (indicator === "macd" || indicator === "all") {
    const m = a.macd;
    lines.push(
      `\n## MACD (12, 26, 9), last 10 candles, oldest first`,
      `- MACD line: ${JSON.stringify(m.macdLine.slice(-10))}`,
      `- Signal line: ${JSON.stringify(m.signalLine.slice(-10))}`,
      `- Histogram: ${JSON.stringify(m.histogram.slice(-10))}`,
      `- Recent crossovers: ${
        m.crossovers.length ? m.crossovers.map((c) => `${c.type} ${c.candlesAgo} candles ago`).join("; ") : "none in the window"
      }`,
    );
  }
  if (indicator === "rsi" || indicator === "all") {
    const r = a.rsi;
    lines.push(
      `\n## RSI (14)`,
      `- Current: ${r.currentValue} (overbought 70, oversold 30)`,
      `- Last 10 values, oldest first: ${JSON.stringify(r.values.slice(-10))}`,
      `- Divergence over the last 30 candles: ${r.divergences.length ? r.divergences.map((d) => d.type).join(", ") : "none"}`,
    );
  }
  if (indicator === "cuphandle" || indicator === "all") {
    const p = a.cuphandle.pattern;
    lines.push(
      `\n## Cup and handle (last 150 candles)`,
      p.detected
        ? `- Detected, confidence ${p.confidence}%: cup from candle ${p.cupStart} to ${p.cupEnd}, handle since; breakout target ${p.targetPrice}`
        : p.confidence > 0
          ? `- A cup without a valid handle yet (confidence ${p.confidence}%); target if it completes ${p.targetPrice}`
          : `- No cup-and-handle shape in the window`,
      `- Consolidation (last 20 candles within 12%): ${a.cuphandle.priceAction.consolidation ? "yes" : "no"}`,
    );
  }
  return lines.join("\n");
}

const TITLES: Record<IndicatorType, string> = {
  macd: "MACD",
  rsi: "RSI",
  cuphandle: "Cup and Handle",
  all: "Full Technical",
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { indicatorType, tokenAddress, timeframe = "15m", userId } = body as {
      indicatorType?: IndicatorType;
      tokenAddress?: string;
      timeframe?: string;
      userId?: string;
    };
    if (!indicatorType || !tokenAddress || !userId) {
      return NextResponse.json({ error: "Missing required fields: indicatorType, tokenAddress, userId" }, { status: 400 });
    }
    if (!["macd", "rsi", "cuphandle", "all"].includes(indicatorType)) {
      return NextResponse.json({ error: "Invalid indicator type. Must be one of: macd, rsi, cuphandle, all" }, { status: 400 });
    }
    if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress.trim())) {
      return NextResponse.json({ error: "RaptorX covers Base tokens: send the token's 0x contract address." }, { status: 400 });
    }
    if (!checkRate(userId)) {
      return NextResponse.json({ error: "Rate limit exceeded. Please try again later." }, { status: 429 });
    }
    if (!process.env.DEEPSEEK_API_KEY) {
      return NextResponse.json({ error: "AI is not configured" }, { status: 500 });
    }

    const address = tokenAddress.trim();
    const tf = CANDLE_FOR[timeframe] ? timeframe : "15m";
    const ctx = await loadTokenLiveContext({ address, tweetCount: 5 });
    const pool = ctx.snapshot?.pairAddress;
    let candles = await getTokenCandles(address, CANDLE_FOR[tf], pool);
    let usedTf = tf;
    // a young token has too few candles at a long size: read a shorter one rather than nothing
    if (candles.length < MIN_CANDLES && tf !== "5m" && tf !== "1m") {
      const shorter = await getTokenCandles(address, "5m", pool);
      if (shorter.length > candles.length) {
        candles = shorter;
        usedTf = "5m";
      }
    }
    const analysis = candles.length >= MIN_CANDLES ? analyzeCandles(candles) : null;
    const chartData = analysis
      ? indicatorType === "all"
        ? { macd: analysis.macd, rsi: analysis.rsi, cuphandle: analysis.cuphandle }
        : analysis[indicatorType]
      : {};

    const token = ctx.snapshot ? `${ctx.snapshot.name} ($${ctx.snapshot.symbol})` : address;
    const prompt = `Write a ${TITLES[indicatorType]} analysis for ${token} on Base${analysis ? ` on the ${usedTf} chart` : ""}.

${
  analysis
    ? indicatorBlock(indicatorType, analysis, usedTf)
    : `## Indicators
Not enough trading history for indicators (${candles.length} candles at ${usedTf}; ${MIN_CANDLES} needed). Say so in one line and base the analysis on the DexScreener price changes, volume and buy/sell counts instead.`
}

${formatTokenLiveContext(ctx)}

## What to write
1. Open with a \`## \` title and a 2-sentence verdict (bullish, bearish or neutral on the ${usedTf} chart, and why).
2. Indicator readout: what the ${indicatorType === "all" ? "MACD, RSI and price pattern" : TITLES[indicatorType]} values above say about momentum and trend. Quote the numbers.
3. Key levels: support and resistance from the data, and what a break of each would mean.
4. Market context: liquidity, volume and buy/sell pressure from DexScreener, and whether they confirm the indicators.
5. Catalysts and sentiment: what the X posts and news say, and whether it supports or contradicts the chart. Skip this section if both are empty.
6. Short-term outlook (24-48h): a bullish and a bearish scenario with the level that triggers each.
7. Confidence (1-10) with one line on why, and the main risk.
Use only the numbers above; never invent values, levels or news. This is analysis, not financial advice.

${LIVE_SOURCES_RULES}`;

    const ai = await getDeepseekClient().chat.completions.create({
      model: DEFAULT_CHAT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are a professional crypto technical analyst. You read real indicator values and live market data and explain them clearly and objectively, with specific levels and no hype." +
            REPORT_STYLE_RULES,
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
      max_tokens: 1800,
      stream: true,
    });

    const encoder = new TextEncoder();
    const head = {
      success: true,
      indicatorType,
      tokenAddress: address,
      timeframe: usedTf,
      chartData,
      sources: {
        candles: candles.length,
        dexScreener: Boolean(ctx.snapshot),
        tweets: ctx.tweets.length,
        news: ctx.news.length,
      },
    };
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(head)}\n\n`));
        try {
          for await (const chunk of ai) {
            const delta = chunk.choices?.[0]?.delta?.content || "";
            if (delta) controller.enqueue(encoder.encode(delta));
          }
        } catch (err) {
          console.error("technical-analysis: stream failed:", err instanceof Error ? err.message : err);
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
    });
  } catch (error) {
    console.error("Technical analysis API error:", error);
    return NextResponse.json(
      { error: "Failed to generate technical analysis", details: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
