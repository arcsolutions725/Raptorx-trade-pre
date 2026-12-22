/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * POST /api/chat: follow-up questions on a token's Intelligence Report (the report's Ask Claw box).
 * Every answer gets the report, DexScreener's live numbers and web news; questions about news, sentiment,
 * price or what's new also get the best live X posts.
 */
import { NextRequest } from "next/server";
import { getDeepseekClient } from "@/lib/ai/deepseekClient";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { isLatestDevelopmentsQuery } from "@/lib/api/tweetQuality";
import { loadTokenLiveContext, formatTokenLiveContext, LIVE_SOURCES_RULES } from "@/lib/ai/liveContext";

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

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { message, reportData, contractAddress, ticker, history, projectName } = body;

    if (!message) {
      return new Response(JSON.stringify({ error: "Message is required" }), {
        status: 400,
      });
    }

    const text = String(message);
    const wantsLatest = isLatestDevelopmentsQuery(text);
    const live = await loadTokenLiveContext({
      address: contractAddress,
      ticker,
      projectName,
      tweets: Boolean(ticker) && (wantsLatest || WANTS_POSTS_RE.test(text)),
    });
    const asset = ticker ? `$${String(ticker).replace(/^\$/, "")}` : "this asset";

    const systemPrompt = `You are Claw, RaptorX's expert crypto token analyst. Answer the user's question about ${asset} fully and directly.

Project Name: ${projectName || "Not provided"}
Contract Address: ${contractAddress || "Not provided"}
Ticker: ${ticker || "Not provided"}

### Intelligence Report (written earlier; the live data below is newer)
${reportData || "No report provided."}

${formatTokenLiveContext(live)}

### How to answer
- Answer every question, including ones the report doesn't cover: use the live data first, then the report, then your own expert knowledge (what the project is, how a mechanism works, market context). Mark figures from memory as approximate.
- When the live numbers differ from the report, the live numbers are current: say what changed.
- Never reply only with "I don't have that data". If one detail is unavailable, say so in one line and still answer the rest.
- This assistant is crypto-only: never refer to stocks or the stock market. Title an asset overview "Market information".
- Do not invent prices, tweets, partnerships, or links.
${wantsLatest ? `- The user asked what's new: lead with the news and X posts, newest first, about ${asset} itself only (ignore posts about other tokens that merely mention it).\n` : ""}- End with a short "Sources:" section with 2-6 links from the live sources or the report when there are any.

${LIVE_SOURCES_RULES}`;

    const messages = [
      { role: "system", content: systemPrompt },
      ...(history || []),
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
