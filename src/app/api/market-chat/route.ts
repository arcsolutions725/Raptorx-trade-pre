/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * POST /api/market-chat: Claw beside a prediction market. Every answer gets the market's live odds and
 * resolution details, the report written for it, and recent web news about the same event, so a question
 * is answered from the market and the news together instead of from the local market alone.
 */
import { NextRequest } from "next/server";
import { getDeepseekClient } from "@/lib/ai/deepseekClient";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { loadMarketNews, loadQuestionNews } from "@/lib/ai/liveContext";
import { formatNewsForPrompt } from "@/lib/api/news";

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

function safeHistory(history: unknown) {
  if (!Array.isArray(history)) return [];
  return history
    .filter(
      (m: any) =>
        m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim(),
    )
    .slice(-8)
    .map((m: any) => ({ role: m.role as "user" | "assistant", content: String(m.content).slice(0, 2000) }));
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { message, reportData, marketTicker, marketTitle, marketData, history } = body;

    if (!message) {
      return new Response(JSON.stringify({ error: "Message is required" }), {
        status: 400,
      });
    }

    const question = String(message);
    const title = String(marketTitle || "").trim();
    const [marketNews, questionNews] = await Promise.all([
      title ? loadMarketNews(title, question) : Promise.resolve([]),
      loadQuestionNews(question),
    ]);
    const seen = new Set(marketNews.map((n) => n.url));
    const extraNews = questionNews.filter((n) => !seen.has(n.url));

    const systemPrompt = `You are Claw, RaptorX's prediction-market analyst, chatting beside one market. Answer the user's question fully. Link this market's live odds and rules to the news about the same event. Do not refuse a question because the local market data does not mention it; use the news and your knowledge, and say when a figure is only an estimate.

Market: ${title || "Not provided"}
Ticker: ${marketTicker || "Not provided"}

### Live market data (odds, volume, outcomes, close time)
${marketData ? JSON.stringify(marketData) : "Not provided"}

### Market report (written earlier; the live odds and news below are newer)
${reportData || "No report provided."}

### Web news about this market
${formatNewsForPrompt(marketNews)}
${extraNews.length ? `\n### Web news on this question\n${formatNewsForPrompt(extraNews)}\n` : ""}
### How to answer
- Lead with the direct answer. Then connect it to the live odds: what the market currently implies, and what the news changes or confirms.
- Use news dates and facts from the articles below. When the market data and the news disagree, say so.
- Give timing, rules and resolution details from the market data when the question asks when or how this settles.
- Do not invent odds, dates, quotes or links. Cite only links that appear in the news, the report or the market data.
- End with a short "Sources:" section listing 2-6 of those links as Markdown links when any are available.`;

    const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: systemPrompt },
      ...safeHistory(history),
      { role: "user", content: question },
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
            const urls = Array.from(
              new Set([...extractUrls(finalText), ...marketNews.map((n) => n.url), ...extraNews.map((n) => n.url)]),
            ).slice(0, 8);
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
    console.error("❌ Claw market follow-up failed:", error);
    return new Response(
      JSON.stringify({
        error: "Failed to process market chat",
        details: error instanceof Error ? error.message : "Unknown error",
      }),
      { status: 500 },
    );
  }
}
