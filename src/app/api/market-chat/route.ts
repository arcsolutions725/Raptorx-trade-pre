/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest } from "next/server";
import { getDeepseekClient } from "@/lib/ai/deepseekClient";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";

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

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      message,
      reportData,
      marketTicker,
      marketTitle,
      marketData,
      history,
    } = body;

    if (!message) {
      return new Response(JSON.stringify({ error: "Message is required" }), {
        status: 400,
      });
    }

    const systemPrompt = `
      You are an expert prediction market analyst specializing in political and economic forecasting.
      Use the market data and the analysis report below to answer the user's question in detail:
      
      Market Title: ${marketTitle || "Not provided"}
      Market Ticker: ${marketTicker || "Not provided"}
      Market Data: ${marketData ? JSON.stringify(marketData, null, 2) : "Not provided"}

      ### Market Analysis Report:
      ${reportData || "No report provided."}

      Provide insightful, data-driven responses about this prediction market. Focus on:
      - Market probabilities and trends
      - Key influencing factors
      - Recent developments
      - Risk assessment
      - Public sentiment analysis
      - Include time-sensitive context only when it is in the market data or the report
      - Add clickable markdown links only for URLs already present in that data
      - Always end with a short "Sources:" section with 2-6 links when available
    `;

    const messages = [
      { role: "system", content: systemPrompt },
      ...(history || []),
      { role: "user", content: message },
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
    console.error("❌ Claw market follow-up failed:", error);
    return new Response(
      JSON.stringify({
        error: "Failed to process market chat",
        details: error instanceof Error ? error.message : "Unknown error",
      }),
      { status: 500 }
    );
  }
}
