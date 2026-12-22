/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { prisma } from "@/lib/prisma";
import { isAdminEmail } from "@/lib/auth/isAdmin";
import { getTokenData } from "@/lib/api/tokenData";
import { getTweetsSearch } from "@/lib/api/tweet";
import { isTokenOnBase } from "@/utils/detectChain";
import { REPORT_IN_SHORT_RULE, REPORT_STYLE_RULES } from "@/lib/reportStyle";
import { getTokenNews, formatNewsForPrompt, type NewsItem } from "@/lib/api/news";
import { within } from "@/lib/ai/liveContext";
import { formatReportTweets } from "@/lib/api/tweetQuality";

// Modified system prompt focused on updating data sections only
const systemPrompt = `You are a professional crypto research analyst and technical writer. Your task is to update specific data-dependent sections of an existing cryptocurrency report with fresh data.

### Requirements:
- Preserve the overall structure and format of the original report
- Focus on updating ONLY the data-dependent sections (Community Chatter, Top Tweets, Coin-O-Metry, Technical Analysis)
- Maintain the same markdown formatting and section structure
- Use complete sentences and well-written paragraphs
- Do NOT fabricate any data. If some data is missing, clearly state "Data not available"

### Sections to Update:

## Community Chatter
Update with fresh sentiment analysis from the provided tweets data:
- Overall sentiment analysis (bullish/bearish/neutral)
- Key community discussions and trending topics
- Engagement metrics and social activity
- Notable influencer mentions or whale discussions

## Top Tweets
Update with the 5 most relevant tweets from the newly provided data:
- Format as: **Username:** Tweet content
- Prioritize tweets containing the ticker, contract address, or project name
- If no tweets in input, write one brief line that tweet cards load from live data when the user refreshes the report (do not use the phrase "No tweet data available for analysis")

## Coin-O-Metry
Update all statistics with fresh data:
- Token Price, Market Cap, Volume, etc.
- Use the same structure as the original report

## Technical Analysis
Update all subsections with fresh data:
- Price & Market Overview
- Trading Indicators
- On-chain Metrics
- Exchange Listings & Availability
- Recent News & Updates
- Risk Assessment

### Instructions:
- Keep the "What It Is" section mostly unchanged (unless there are significant project changes), except its first line, the "**In short:**" TL;DR: write it fresh from the new data, following this rule:
${REPORT_IN_SHORT_RULE}
- Preserve the overall tone and style of the original report
- Clearly indicate when data has been refreshed with current timestamp
- Focus on providing factual updates based on the new data`;

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY,
});

function requireUserId(req: NextRequest): string {
  const uid = req.headers.get("x-user-id");
  if (!uid) throw new Error("Missing x-user-id header (User.cuid).");
  return uid;
}

export async function POST(request: NextRequest) {
  try {
    const userId = requireUserId(request);
    const body = await request.json();
    const reportId = body?.reportId as string | undefined;
    const wantsStream = Boolean(body?.stream);

    if (!reportId) {
      return NextResponse.json(
        { error: "reportId is required" },
        { status: 400 }
      );
    }

    // Get user and verify permissions
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user)
      return NextResponse.json({ error: "User not found" }, { status: 401 });

    const isAdmin = isAdminEmail(user.email);

    // Fetch the existing report
    const existingReport = await prisma.report.findUnique({
      where: { id: reportId },
    });

    if (!existingReport) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }

    // Verify ownership or admin access
    if (existingReport.userId !== userId && !isAdmin) {
      return NextResponse.json(
        { error: "Unauthorized to regenerate this report" },
        { status: 403 }
      );
    }

    // Extract necessary data from existing report
    const {
      contractAddress,
      ticker,
      projectName,
      content: existingContent,
    } = existingReport;

    // Fetch fresh token data
    const tokenData = await getTokenData(contractAddress);
    if ((tokenData as any).error) {
      return NextResponse.json(
        { error: (tokenData as any).error },
        { status: 500 }
      );
    }

    if (!isTokenOnBase({ address: contractAddress, dexData: (tokenData as any).dexData })) {
      return NextResponse.json(
        { error: "RaptorX covers Base tokens only, and this token wasn't found on Base." },
        { status: 400 }
      );
    }
    const detectedChain = "base";

    // Fresh tweets and news
    const newsPromise = within(
      getTokenNews({ ticker, projectName: projectName || (tokenData as any).dexData?.baseToken?.name }),
      8_000,
      [] as NewsItem[],
    );
    const tweetsData = await getTweetsSearch(
      contractAddress,
      ticker,
      projectName || undefined,
      40
    );
    const rawTweetsArray =
      (tweetsData as any).success && (tweetsData as any).data?.length > 0
        ? (tweetsData as any).data
        : [];

    const formattedTweets = formatReportTweets(rawTweetsArray, ticker, projectName || undefined);
    const news = await newsPromise;

    // Create optimized AI prompt for regeneration
    const aiPrompt = `Update the data-dependent sections of this cryptocurrency report with fresh data:

**Existing Report:**
${existingContent}

**Inputs for Update:**
- Contract Address: ${contractAddress}
- Ticker: ${ticker}
- Project Name: ${projectName || "Not provided"}

### Fresh DexScreener Data:
${JSON.stringify((tokenData as any).dexData, null, 2)}

### Fresh CoinGecko Data:
${JSON.stringify((tokenData as any).coingeckoData, null, 2)}

### Fresh Tweets Analysis:
${formattedTweets}

### Fresh Web News (recent articles):
${formatNewsForPrompt(news)}

### Requirements:
- Rewrite "Recent News & Updates" from the fresh web news and tweets: what happened, when, and the source as a markdown link. If both are empty, say there is no recent coverage
- Preserve the overall structure and formatting of the original report
- Update ONLY the data-dependent sections (Community Chatter, Top Tweets, Coin-O-Metry, Technical Analysis)
- Keep the "What It Is" section mostly unchanged, but open it with a fresh "**In short:**" line from the new data (add one if the report has none)
- For Top Tweets section, extract and format the 5 most relevant tweets from the newly provided data
- If some data is missing, state clearly "Data not available" instead of guessing
- Add a note at the beginning indicating this is a refreshed report with current timestamp`;

    const finishRegeneration = async (regeneratedReport: string) => {
      const regenerationTimestamp = new Date().toISOString();

      await prisma.report.update({
        where: { id: reportId },
        data: {
          chain: detectedChain,
          content: regeneratedReport,
          dexData: (tokenData as any).dexData ?? undefined,
          tweetsData: rawTweetsArray || undefined,
          updatedAt: new Date(),
        },
      });

      if (isAdmin) {
        const systemReport = await prisma.systemReport.findFirst({
          where: {
            contractAddress: { equals: contractAddress, mode: "insensitive" },
            ticker: { equals: ticker, mode: "insensitive" },
          },
        });

        if (systemReport) {
          await prisma.systemReport.update({
            where: { id: systemReport.id },
            data: {
              chain: detectedChain,
              content: regeneratedReport,
              dexData: (tokenData as any).dexData ?? undefined,
              tweetsData: rawTweetsArray || undefined,
            },
          });
        }
      }

      return {
        success: true,
        source: "regenerated",
        report: regeneratedReport,
        tweetsAnalyzed: (tweetsData as any).data?.length || 0,
        metadata: {
          contractAddress,
          ticker,
          projectName: projectName || null,
          regeneratedAt: regenerationTimestamp,
          dataSourcesUsed: {
            dexScreener: !!(tokenData as any).dexData,
            coinGecko: !!(tokenData as any).coingeckoData,
            tweets:
              (tweetsData as any).success &&
              ((tweetsData as any).data?.length || 0) > 0,
          },
        },
        saved: {
          reportId,
          updatedAt: regenerationTimestamp,
        },
      };
    };

    if (wantsStream) {
      const encoder = new TextEncoder();
      const sse = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (payload: Record<string, unknown>) => {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
            );
          };
          try {
            let fullReport = "";
            const aiStream = await client.chat.completions.create({
              model: "deepseek-chat",
              messages: [
                { role: "system", content: systemPrompt + REPORT_STYLE_RULES },
                { role: "user", content: aiPrompt },
              ],
              temperature: 0.3,
              max_tokens: 4000,
              stream: true,
            });
            for await (const part of aiStream) {
              const delta = (
                part as { choices?: { delta?: { content?: string } }[] }
              ).choices?.[0]?.delta?.content;
              if (delta) {
                fullReport += delta;
                send({ type: "token", text: delta });
              }
            }
            const payload = await finishRegeneration(fullReport);
            send({ type: "done", ...payload });
          } catch (e: unknown) {
            const message = e instanceof Error ? e.message : "Unknown error";
            send({ type: "error", message });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(sse, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const aiResponse = await client.chat.completions.create({
      model: "deepseek-chat",
      messages: [
        { role: "system", content: systemPrompt + REPORT_STYLE_RULES },
        { role: "user", content: aiPrompt },
      ],
      temperature: 0.3,
      max_tokens: 4000,
    });

    const regeneratedReport = aiResponse.choices?.[0]?.message?.content || "";
    const basePayload = await finishRegeneration(regeneratedReport);
    return NextResponse.json({
      ...basePayload,
      tokenData,
    });
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    const status = msg.includes("x-user-id") ? 401 : 500;
    return NextResponse.json(
      { error: "Failed to regenerate report", details: msg },
      { status }
    );
  }
}
