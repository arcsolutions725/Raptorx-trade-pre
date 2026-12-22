/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { prisma } from "@/lib/prisma";
import { isAdminEmail } from "@/lib/auth/isAdmin";
import { getTokenData } from "@/lib/api/tokenData";
import { getTweetsSearch } from "@/lib/api/tweet";
import { getTokenNews, formatNewsForPrompt, type NewsItem } from "@/lib/api/news";
import { within } from "@/lib/ai/liveContext";
import { formatReportTweets } from "@/lib/api/tweetQuality";
import { isTokenOnBase } from "@/utils/detectChain";
import { REPORT_IN_SHORT_RULE, REPORT_STYLE_RULES } from "@/lib/reportStyle";

/** Flip to false to resume the daily 200-token auto-report cron. */
const DAILY_AUTO_REPORTS_PAUSED = true;

function pausedResponse() {
  return NextResponse.json({
    success: true,
    paused: true,
    message: "Daily auto report generation is paused.",
    processed: 0,
    results: [],
  });
}

const systemPrompt = `You are a professional crypto research analyst and technical writer. Your task is to generate a well-structured, comprehensive, and visually appealing technical report about a cryptocurrency project.

### Requirements:
- Output must be in **detailed, document-style format** with **clear headings** and **multiple sections**.
- Use complete sentences and **well-written paragraphs**. Avoid single-line summaries unless explicitly instructed.
- Use **Markdown formatting** for sections, sub-sections, and bullet points.
- Include relevant stats and analytics from the provided Dexscreener, CoinGecko, and Twitter data.
- Incorporate latest community trends, news, and updates whenever available.
- Do NOT fabricate any data. If some data is missing, clearly state **"Data not available"**.

### Report Structure:

## 1. What It Is
${REPORT_IN_SHORT_RULE}
Then a concise summary of the project mentioning the ticker, project name, and contract address. Include basic project description and key characteristics from the data.

## 2. Community Chatter
Analyze sentiment from Twitter, community channels, and user chatter based on the provided tweets data. Structure this section as:
- Overall sentiment analysis (bullish/bearish/neutral)
- Key community discussions and trending topics
- Engagement metrics and social activity
- Notable influencer mentions or whale discussions
- Caution flags or positive momentum indicators

Example style: "The community on X are bullishly rallying around $AURA. 24-hour timeline shows activity that has picked up where engagement has 5X'd with people calling for all sorts of high valuations. While the majority of emotions are bullishly high, some request to exercise caution due to bundling, etc."

## 3. Top Tweets
Show the **5 most relevant tweets** based on engagement from the provided tweets data. For each tweet, format as:
**@Username:** Tweet content
- Extract individual tweets from the tweetsData array provided
- Include usernames, tweet content, and media when available
- Prioritize tweets containing the ticker, contract address, or project name
- If no tweets in input, write one brief line that tweet cards load from live data when the user refreshes the report (do not use the phrase "No tweet data available for analysis")

## 4. Coin-O-Metry
Present key statistics in a structured format:
- **Token Price:** Current USD price
- **Market Cap:** Current market capitalization  
- **All-Time High Price:** Highest price reached
- **All-Time High Market Cap:** Peak market cap
- **24-Hour Price Change:** Percentage change
- **24-Hour Volume:** Trading volume
- **Total Holders:** Number of token holders (if available)
- **Launch Date & Token Age:** When launched and how old
- **Launchpad:** Platform used for launch (if available)
- **Contract Address:** With clear formatting for copying

## 5. Technical Analysis
Split into focused categories:
### Price & Market Overview
- Current metrics, ATH/ATL analysis, liquidity assessment

### Trading Indicators  
- Volume analysis, buy/sell pressure, trend patterns

### On-chain Metrics
- Holder distribution, wallet behavior, transaction patterns

### Exchange Listings & Availability
- Current listings, trading pairs, accessibility

### Recent News & Updates
- Latest developments from the web news articles, social media and official channels, newest first, each with its date and source link

### Risk Assessment
- Potential concerns, volatility analysis, caution areas

### Instructions:
- Make the report visually structured like a professional research document
- Use clear headings and subheadings for easy navigation  
- Focus on factual analysis based on provided data
- Maintain professional tone while being accessible
- Include specific numbers and metrics wherever possible
- If data is missing for any section, clearly state "Data not available" rather than guessing`;

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY,
});

function requireUserId(req: NextRequest): string {
  const uid = req.headers.get("x-user-id");
  if (!uid) throw new Error("Missing x-user-id header (User.cuid).");
  return uid;
}

const normAddr = (s: string) => s.trim().toLowerCase();
const normTicker = (s: string) => s.trim().toUpperCase();

async function awardReportPoints(userId: string) {
  // Skip points awarding for system cron jobs
  if (userId === "system-cron-daily-reports") {
    return;
  }

  // normalize "today" at midnight
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Only fetch what we need
  const userForTasks = await prisma.user.findUnique({
    where: { id: userId },
    select: { lastReportDate: true, reportsToday: true },
  });

  if (!userForTasks) return;

  const { lastReportDate, reportsToday } = userForTasks;
  const isNewDay = !lastReportDate || lastReportDate < today;

  // If reportsToday was ever null, coerce it
  const safeReportsToday = typeof reportsToday === "number" ? reportsToday : 0;

  // Cap at 3 reports per day -> max 300 pts/day for reports
  const reachedDailyCap = !isNewDay && safeReportsToday >= 3;

  await prisma.user.update({
    where: { id: userId },
    data: {
      ...(reachedDailyCap ? {} : { points: { increment: 100 } }),
      lastReportDate: new Date(),
      reportsToday: isNewDay ? 1 : Math.min(safeReportsToday + 1, 3),
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    const userId = requireUserId(request);
    if (DAILY_AUTO_REPORTS_PAUSED && userId === "system-cron-daily-reports") {
      return pausedResponse();
    }
    const {
      contractAddress,
      ticker,
      projectName,
      storeToSystem, // admin-only path
      overwrite, // admin confirm
    } = await request.json();

    if (!contractAddress || !ticker) {
      return NextResponse.json(
        { error: "contractAddress and ticker are required" },
        { status: 400 }
      );
    }

    // Handle system cron job user
    const isSystemUser = userId === "system-cron-daily-reports";
    let user: any = null;
    let isAdmin = false;

    if (isSystemUser) {
      // For system cron jobs, create a virtual admin user
      isAdmin = true;
      user = { id: userId, email: "system@cron.internal" };
    } else {
      user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user)
        return NextResponse.json({ error: "User not found" }, { status: 401 });
      isAdmin = isAdminEmail(user.email);
    }
    const addr = normAddr(contractAddress);
    const tkr = normTicker(ticker);

    // ---------- FAST-PATH for normal users: reuse SystemReport if exists ----------
    if (!storeToSystem) {
      const userReport = await prisma.report.findFirst({
        where: {
          contractAddress: { equals: addr, mode: "insensitive" },
          ticker: { equals: tkr, mode: "insensitive" },
          userId: userId,
        },
      });

      if (userReport) {
        // Detect chain from existing report data
        const reportChain = "base";

        const created = await prisma.report.create({
          data: {
            userId,
            contractAddress: addr,
            ticker: tkr,
            chain: reportChain,
            projectName: userReport.projectName ?? projectName ?? undefined,
            content: userReport.content,
            dexData: userReport.dexData ?? undefined,
            tweetsData: userReport.tweetsData ?? undefined,
            securityData: userReport.securityData ?? undefined,
            holdersData: userReport.holdersData ?? undefined,
            conversation: { create: {} },
          },
          include: {
            conversation: {
              select: { id: true, createdAt: true, updatedAt: true },
            },
          },
        });

        const userTweetsData = userReport.tweetsData as any;
        const tweetsCount = Array.isArray(userTweetsData)
          ? userTweetsData.length
          : 0;
        await awardReportPoints(userId);
        return NextResponse.json({
          success: true,
          source: "systemreports",
          report: userReport.content,
          tokenData: {
            dexData: userReport.dexData ?? null,
            coingeckoData: null,
          },
          tweetsData: { success: true, data: userTweetsData || [] },
          tweetsAnalyzed: tweetsCount,
          metadata: {
            contractAddress: addr,
            ticker: tkr,
            projectName: created.projectName ?? null,
            generatedAt: new Date().toISOString(),
            dataSourcesUsed: {
              dexScreener: !!userReport.dexData,
              coinGecko: false,
              tweets: tweetsCount > 0,
            },
          },
          saved: {
            reportId: created.id,
            conversationId: created.conversation?.id ?? null,
            createdAt: created.createdAt,
          },
        });
      }

      const sysReport = await prisma.systemReport.findFirst({
        where: {
          contractAddress: { equals: addr, mode: "insensitive" },
          ticker: { equals: tkr, mode: "insensitive" },
        },
      });

      if (sysReport) {
        // Detect chain from system report data
        const sysReportChain = "base";

        const created = await prisma.report.create({
          data: {
            userId,
            contractAddress: addr,
            ticker: tkr,
            chain: sysReportChain,
            projectName: sysReport.projectName ?? projectName ?? undefined,
            content: sysReport.content,
            dexData: sysReport.dexData ?? undefined,
            tweetsData: sysReport.tweetsData ?? undefined,
            securityData: sysReport.securityData ?? undefined,
            holdersData: sysReport.holdersData ?? undefined,
            conversation: { create: {} },
          },
          include: {
            conversation: {
              select: { id: true, createdAt: true, updatedAt: true },
            },
          },
        });

        const systemTweetsData = sysReport.tweetsData as any;
        const tweetsCount = Array.isArray(systemTweetsData)
          ? systemTweetsData.length
          : 0;

        await awardReportPoints(userId);

        return NextResponse.json({
          success: true,
          source: "systemreports",
          report: sysReport.content,
          tokenData: {
            dexData: sysReport.dexData ?? null,
            coingeckoData: null,
          },
          tweetsData: { success: true, data: systemTweetsData || [] },
          tweetsAnalyzed: tweetsCount,
          metadata: {
            contractAddress: addr,
            ticker: tkr,
            projectName: created.projectName ?? null,
            generatedAt: new Date().toISOString(),
            dataSourcesUsed: {
              dexScreener: !!sysReport.dexData,
              coinGecko: false,
              tweets: tweetsCount > 0,
            },
          },
          saved: {
            reportId: created.id,
            conversationId: created.conversation?.id ?? null,
            createdAt: created.createdAt,
          },
        });
      }
      // else fall through and generate fresh
    }

    // ---------- Admin protections (no duplicates on store) ----------
    if (storeToSystem && !isAdmin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // If a system report exists and overwrite not confirmed -> 409 so UI can confirm
    if (storeToSystem) {
      const exists = await prisma.systemReport.findFirst({
        where: {
          contractAddress: { equals: addr, mode: "insensitive" },
          ticker: { equals: tkr, mode: "insensitive" },
        },
        select: { id: true, updatedAt: true },
      });
      if (exists && !overwrite) {
        return NextResponse.json(
          { exists: true, message: "System report already exists." },
          { status: 409 }
        );
      }
    }

    // ---------- Full generation ----------
    const tokenData = await getTokenData(addr);
    if ((tokenData as any).error) {
      return NextResponse.json(
        { error: (tokenData as any).error },
        { status: 500 }
      );
    }

    if (!isTokenOnBase({ address: addr, dexData: (tokenData as any).dexData })) {
      return NextResponse.json(
        { error: "RaptorX covers Base tokens only, and this token wasn't found on Base." },
        { status: 400 }
      );
    }
    const detectedChain = "base";

    const newsPromise = within(
      getTokenNews({ ticker: tkr, projectName: projectName || (tokenData as any).dexData?.baseToken?.name }),
      8_000,
      [] as NewsItem[],
    );
    const tweetsData = await getTweetsSearch(addr, tkr, projectName, 40);
    const rawTweetsArray =
      (tweetsData as any).success && (tweetsData as any).data?.length > 0
        ? (tweetsData as any).data
        : [];

    const formattedTweets = formatReportTweets(rawTweetsArray, tkr, projectName || undefined);
    const news = await newsPromise;

    const aiPrompt = `Generate a structured technical report for the cryptocurrency project:

**Inputs:**
- Contract Address: ${addr}
- Ticker: ${tkr}
- Project Name: ${projectName || "Not provided"}
- Blockchain: Base

### DexScreener Data:
${JSON.stringify((tokenData as any).dexData, null, 2)}

### CoinGecko Data:
${JSON.stringify((tokenData as any).coingeckoData, null, 2)}

### Top Tweets Analysis:
${formattedTweets}

### Web News (recent articles):
${formatNewsForPrompt(news)}

### Requirements:
- Build "Recent News & Updates" from the web news and the tweets: what happened, when, and the source as a markdown link. If both are empty, say there is no recent coverage
- Follow the exact report structure outlined in the system prompt
- Include all available stats, links, and relevant insights
- Analyze the tweets for sentiment, trends, and key mentions in the Community Chatter section
- For Top Tweets section, extract and format the 5 most relevant tweets from the provided data
- If some data is missing, state clearly **"Data not available"** instead of guessing
- Focus on creating a professional, readable report structure
- Make sure each section provides substantial analysis and insights`;

    const aiResponse = await client.chat.completions.create({
      model: "deepseek-chat",
      messages: [
        { role: "system", content: systemPrompt + REPORT_STYLE_RULES },
        { role: "user", content: aiPrompt },
      ],
      temperature: 0.7,
      max_tokens: 4000,
    });

    const generatedReport = aiResponse.choices?.[0]?.message?.content || "";

    // ---------- Admin "Generate and Store": UPDATE existing row by id (case-insensitive match), else CREATE ----------
    if (storeToSystem && isAdmin) {
      const existingCI = await prisma.systemReport.findFirst({
        where: {
          contractAddress: { equals: addr, mode: "insensitive" },
          ticker: { equals: tkr, mode: "insensitive" },
        },
        select: { id: true },
      });

      if (existingCI) {
        // Update the single existing row — no new row created
        await prisma.systemReport.update({
          where: { id: existingCI.id },
          data: {
            contractAddress: addr, // normalize on write
            ticker: tkr, // normalize on write
            chain: detectedChain,
            projectName: projectName || undefined,
            content: generatedReport,
            dexData: (tokenData as any).dexData ?? undefined,
            tweetsData: rawTweetsArray || undefined,
            // updatedAt auto via @updatedAt
          },
        });
      } else {
        // No match -> create a new normalized row
        await prisma.systemReport.create({
          data: {
            contractAddress: addr,
            ticker: tkr,
            chain: detectedChain,
            projectName: projectName || undefined,
            content: generatedReport,
            dexData: (tokenData as any).dexData ?? undefined,
            tweetsData: rawTweetsArray || undefined,
          },
        });
      }
    }

    // ---------- Always create a per-user Report row (skip for system users) ----------
    let created: any = null;
    if (!isSystemUser) {
      created = await prisma.report.create({
        data: {
          userId,
          contractAddress: addr,
          ticker: tkr,
          chain: detectedChain,
          projectName: projectName || undefined,
          content: generatedReport,
          dexData: (tokenData as any).dexData ?? undefined,
          tweetsData: rawTweetsArray || undefined,
          conversation: { create: {} },
        },
        include: {
          conversation: {
            select: { id: true, createdAt: true, updatedAt: true },
          },
        },
      });
    }

    await awardReportPoints(userId);

    return NextResponse.json({
      success: true,
      source: storeToSystem ? "generated+stored" : "generated",
      report: generatedReport,
      tokenData,
      tweets: tweetsData,
      tweetsAnalyzed: (tweetsData as any).data?.length || 0,
      metadata: {
        contractAddress: addr,
        ticker: tkr,
        projectName: projectName || null,
        generatedAt: new Date().toISOString(),
        dataSourcesUsed: {
          dexScreener: !!(tokenData as any).dexData,
          coinGecko: !!(tokenData as any).coingeckoData,
          tweets:
            (tweetsData as any).success &&
            ((tweetsData as any).data?.length || 0) > 0,
        },
      },
      saved: created
        ? {
            reportId: created.id,
            conversationId: created.conversation?.id ?? null,
            createdAt: created.createdAt,
          }
        : null,
    });
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    const status = msg.includes("x-user-id") ? 401 : 500;
    return NextResponse.json(
      { error: "Failed to generate report", details: msg },
      { status }
    );
  }
}

// GET handler for Vercel cron jobs
export async function GET(request: NextRequest) {
  if (DAILY_AUTO_REPORTS_PAUSED) {
    return pausedResponse();
  }

  try {
    const { searchParams } = new URL(request.url);
    const chain = "base";
    const batch = parseInt(searchParams.get("batch") || "1");
    const of = parseInt(searchParams.get("of") || "10");
    const count = parseInt(searchParams.get("count") || "10");

    // Validate parameters
    if (batch < 1 || batch > of || count < 1) {
      return NextResponse.json(
        { error: "Invalid batch parameters" },
        { status: 400 }
      );
    }

    // Check if Birdeye API key is available
    const apiKey = process.env.BIRDEYE_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Missing BIRDEYE_API_KEY" },
        { status: 500 }
      );
    }

    // Fetch trending tokens based on chain
    const limit = count;
    const offset = (batch - 1) * count;

    const trendingResponse = await fetch(
      `${
        process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"
      }/api/trending`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chain: chain,
          limit: limit,
          offset: offset,
          sort_by: "v24hUSD",
          sort_type: "desc",
          min_liquidity: 1000,
          verified_only: false,
          include_creation: false,
        }),
      }
    );

    if (!trendingResponse.ok) {
      console.error(
        "Failed to fetch trending tokens:",
        trendingResponse.status
      );
      return NextResponse.json(
        { error: "Failed to fetch trending tokens" },
        { status: 500 }
      );
    }

    const trendingData = await trendingResponse.json();
    const tokens = trendingData.items || [];

    if (tokens.length === 0) {
      console.log(`No tokens found for ${chain} batch ${batch}/${of}`);
      return NextResponse.json({
        success: true,
        message: `No tokens found for ${chain} batch ${batch}/${of}`,
        processed: 0,
        results: [],
      });
    }

    const systemUserId = "system-cron-daily-reports";
    const results = [];

    // Process each token
    for (const token of tokens) {
      try {
        const contractAddress = token.tokenAddress;
        const ticker = token.symbol;
        const projectName = token.name;

        if (!contractAddress || !ticker) {
          console.warn(`Skipping token due to missing data:`, {
            contractAddress,
            ticker,
          });
          continue;
        }

        // Generate report by calling the POST endpoint internally
        const reportResponse = await fetch(
          `${
            process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"
          }/api/systemreports/generate-daily`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-user-id": systemUserId,
            },
            body: JSON.stringify({
              contractAddress: contractAddress,
              ticker: ticker,
              projectName: projectName,
              storeToSystem: true,
              overwrite: true,
            }),
          }
        );

        if (reportResponse.ok) {
          const reportData = await reportResponse.json();
          results.push({
            contractAddress,
            ticker,
            projectName,
            success: true,
            reportId: reportData.saved?.reportId,
          });
          console.log(
            `Successfully generated report for ${ticker} (${contractAddress})`
          );
        } else {
          const errorData = await reportResponse.json().catch(() => ({}));
          results.push({
            contractAddress,
            ticker,
            projectName,
            success: false,
            error: errorData.error || `HTTP ${reportResponse.status}`,
          });
          console.warn(
            `Failed to generate report for ${ticker} (${contractAddress}):`,
            errorData.error
          );
        }
      } catch (error) {
        console.error(`Error processing token:`, error);
        results.push({
          contractAddress: token.tokenAddress,
          ticker: token.symbol,
          projectName: token.name,
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    const failCount = results.filter((r) => !r.success).length;

    console.log(
      `Batch ${batch}/${of} for ${chain} completed: ${successCount} success, ${failCount} failed`
    );

    return NextResponse.json({
      success: true,
      chain,
      batch,
      of,
      requested: count,
      processed: results.length,
      successCount,
      failCount,
      results,
    });
  } catch (error) {
    console.error("Cron job error:", error);
    return NextResponse.json(
      {
        error: "Cron job failed",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
