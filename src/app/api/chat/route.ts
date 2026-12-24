/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * POST /api/chat: the chat beside a token's Intelligence Report (the report's Ask Claw box). It answers any
 * crypto question, not only about the report's token. Every answer gets the report, DexScreener's live numbers
 * and web news; questions about news, sentiment, price or what's new also get the best live X posts; another
 * token named in the question gets its own live data.
 */
import { NextRequest } from "next/server";
import { getDeepseekClient } from "@/lib/ai/deepseekClient";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { formatTweetsForPrompt, isLatestDevelopmentsQuery, savedReportTweets } from "@/lib/api/tweetQuality";
import {
  loadTokenLiveContext,
  formatTokenLiveContext,
  loadQuestionNews,
  within,
  LIVE_SOURCES_RULES,
} from "@/lib/ai/liveContext";
import { formatNewsForPrompt } from "@/lib/api/news";
import { searchBaseToken } from "@/lib/ai/tools/crypto/dexToken";
import { detectTokenMention } from "@/lib/ai/tools/crypto";

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/\S+|www\.\S+/gi) || [];
  return Array.from(
    new Set(
      matches
        .map((u) => u.replace(/[),.;!?]+$/g, ""))
        .map((u) => (u.startsWith("www.") ? `https://${u}` : u)),
    ),
  );
}

function hasSourcesSection(text: string): boolean {
  return (
    /(^|\n)\s*Sources\s*:\s*($|\n)/i.test(text) ||
    /(^|\n)\s*#{1,6}\s*Sources\b.*($|\n)/i.test(text)
  );
}

/** Questions whose answer lives on X: news, sentiment, hype, price moves, team or listing chatter. */
const WANTS_POSTS_RE =
  /\b(news|tweets?|posts?|twitter|x\.com|sentiment|community|hype|buzz|people|saying|why\s+(is|did|has)|pump|dump|dip|rall(y|ied)|moon|crash|listing|listed|partnership|announce|team|dev|rug|scam|whales?|today|now|update)\b/i;

/** "from X", "on X", "X sentiment": the platform, not a token ticker. */
const WANTS_X_RE = /\b(?:from|on|via)\s+x\b|\bx\s+(?:sentiment|posts?|chatter|buzz)\b|\bsentiment\s+(?:from|on)\s+x\b/i;

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { message, reportData, contractAddress, ticker, history, projectName, tweets: reportTweetsRaw } = body;

    if (!message) {
      return new Response(JSON.stringify({ error: "Message is required" }), {
        status: 400,
      });
    }

    const text = String(message);
    const wantsLatest = isLatestDevelopmentsQuery(text);
    const wantsPosts = wantsLatest || WANTS_POSTS_RE.test(text) || WANTS_X_RE.test(text);
    const asset = ticker ? `$${String(ticker).replace(/^\$/, "")}` : "this asset";
    const reportTicker = String(ticker ?? "").replace(/^\$/, "").toLowerCase();
    const reportAddress = String(contractAddress ?? "").toLowerCase();

    // The trader may ask about anything, not only the report's token: another token named in the question
    // ("what about the ants token", $AERO, an 0x address) gets its own live data, any other question the news
    // its words find.
    const mention = detectTokenMention(text);
    const mentionQuery = mention?.query.replace(/^\$/, "") ?? "";
    const aboutOtherToken =
      Boolean(mention) &&
      mentionQuery.toLowerCase() !== reportTicker &&
      mentionQuery.toLowerCase() !== reportAddress &&
      (projectName ? mentionQuery.toLowerCase() !== String(projectName).toLowerCase() : true);
    const searchReportPosts = Boolean(ticker) && wantsPosts && !aboutOtherToken;
    const [live, other, questionNews] = await Promise.all([
      loadTokenLiveContext({
        address: contractAddress,
        ticker,
        projectName,
        tweets: searchReportPosts,
        tweetCount: wantsPosts ? 8 : 6,
        news: !aboutOtherToken,
      }),
      aboutOtherToken
        ? within(searchBaseToken(mentionQuery), 7_000, null).then((snap) =>
            snap
              ? loadTokenLiveContext({ snapshot: snap, address: snap.tokenAddress, ticker: snap.symbol, projectName: snap.name })
              : null,
          )
        : Promise.resolve(null),
      aboutOtherToken ? Promise.resolve([]) : loadQuestionNews(text),
    ]);
    const otherBlock = aboutOtherToken
      ? other?.snapshot
        ? `\n\n## The token the user is asking about now: ${other.snapshot.name} ($${other.snapshot.symbol})\n${formatTokenLiveContext(other)}`
        : `\n\n## The token the user is asking about now: "${mentionQuery}"\nIt wasn't found among liquid Base pools right now. Answer from your own knowledge (what it is, chain, narrative, risks), say in one line that live Base data wasn't available, and that its 0x contract address gives exact numbers.`
      : "";
    const reportTokenNews = new Set(live.news.map((n) => n.url));
    const extraNews = questionNews.filter((n) => !reportTokenNews.has(n.url));
    const newsBlock = extraNews.length
      ? `\n\n### Web news on this question (recent articles)\n${formatNewsForPrompt(extraNews)}`
      : "";
    const savedPosts = searchReportPosts
      ? savedReportTweets(reportTweetsRaw, String(ticker).replace(/^\$/, ""), projectName || undefined, 8)
      : [];
    const savedBlock = savedPosts.length
      ? `\n\n### X posts saved with this report\nThese posts were pulled for the report. Use them when the live search is thin, and prefer a newer live post when both cover the same point.\n${formatTweetsForPrompt(savedPosts)}`
      : "";

    const systemPrompt = `You are Claw, RaptorX's expert crypto analyst, chatting beside the Intelligence Report on ${asset}. The trader can ask about anything: this token, any other token or chain, the wider market, trading, DeFi, macro or news. Answer every question fully and directly; never refuse because a question isn't about ${asset}.

Report token: ${projectName || "Not provided"} (${ticker || "no ticker"}), contract ${contractAddress || "not provided"} on Base

### Intelligence Report on ${asset} (written earlier; the live data below is newer)
${reportData || "No report provided."}

${formatTokenLiveContext(live, { tweets: searchReportPosts })}${savedBlock}${otherBlock}${newsBlock}

### How to answer
- Work out what the question is about. If it's ${asset}, use its live data and the report. If it's another token or topic, answer about that, using its live data or news below when given and your own expert knowledge otherwise; bring in ${asset} only when comparing helps.
- Never say you only have data on ${asset} or that the report doesn't cover it. If live numbers for something are unavailable, say so in one short line and still give a full answer from your knowledge, marking figures as approximate.
- When live numbers differ from the report, the live numbers are current: say what changed.
- For sentiment, chatter, or what people are saying on X, answer from the live X posts, the posts saved with the report, the report's own sentiment section, and the web news. Credit the posts you use. If the live search missed, use the saved report posts and the news, and say the live refresh did not return. Do not say X is silent when the report or its saved posts contain posts.
- This assistant is crypto-focused: never refer to stocks or the stock market. Title an asset overview "Market information".
- Do not invent prices, tweets, partnerships, contract addresses, or links.
${wantsLatest ? `- The user asked what's new: lead with the news and X posts, newest first, about the asset they asked about (ignore posts about other tokens that merely mention it).\n` : ""}- End with a short "Sources:" section with 2-6 links from the live sources or the report when there are any.

${LIVE_SOURCES_RULES}`;

    const messages = [
      { role: "system", content: systemPrompt },
      ...(Array.isArray(history) ? history : [])
        .filter(
          (m: any) =>
            m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim(),
        )
        .slice(-8)
        .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 2000) })),
      { role: "user", content: text },
    ];

    const responseStream = await getDeepseekClient().chat.completions.create({
      model: DEFAULT_CHAT_MODEL,
      messages,
      temperature: 0.2,
      stream: true,
    });

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        let finalText = "";
        try {
          for await (const chunk of responseStream) {
            const delta = chunk.choices?.[0]?.delta?.content || "";
            finalText += delta;
            controller.enqueue(encoder.encode(delta));
          }
          if (!hasSourcesSection(finalText)) {
            const urls = extractUrls(finalText).slice(0, 8);
            if (urls.length > 0) {
              const sources = `\n\nSources:\n${urls.map((u) => `- [${u}](${u})`).join("\n")}\n`;
              controller.enqueue(encoder.encode(sources));
            }
          }
        } catch (err) {
          console.error("Streaming error:", err);
        } finally {
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
        "Transfer-Encoding": "chunked",
      },
    });
  } catch (error: any) {
    console.error("❌ Claw follow-up chat failed:", error);
    return new Response(
      JSON.stringify({
        error: "Failed to process AI chat",
        details: error instanceof Error ? error.message : "Unknown error",
      }),
      { status: 500 }
    );
  }
}
