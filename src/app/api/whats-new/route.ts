/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { getTweetsSearch } from "@/lib/api/tweet";
import { getDexscreenerData } from "@/lib/api/dexscreener";
import {
  collectProjectSocials,
  type ProjectSocialLinks,
} from "@/lib/api/projectSocials";
import { selectTopQualityTweets, toWhatsNewTweet } from "@/lib/api/tweetQuality";
import { loadTokenLiveContext, formatTokenLiveContext } from "@/lib/ai/liveContext";

const client = new OpenAI({
  baseURL: "https://api.deepseek.com",
  apiKey: process.env.DEEPSEEK_API_KEY,
});

function requireUserId(req: NextRequest): string {
  const uid = req.headers.get("x-user-id");
  if (!uid) throw new Error("Missing x-user-id header (User.cuid).");
  return uid;
}

type ProjectMeta = {
  links: ProjectSocialLinks;
  imageUrl?: string;
};

async function loadProjectMeta(
  contractAddress: string,
  chain?: string,
): Promise<ProjectMeta> {
  if (!contractAddress) return { links: {} };
  try {
    const dex = await Promise.race([
      getDexscreenerData(contractAddress, chain),
      new Promise<{ error: string }>((resolve) =>
        setTimeout(() => resolve({ error: "timeout" }), 6000),
      ),
    ]);
    if (!dex || "error" in dex) return { links: {} };
    return {
      links: collectProjectSocials({ info: dex.info }),
      imageUrl: dex.info?.imageUrl || undefined,
    };
  } catch {
    return { links: {} };
  }
}

export type WhatsNewParagraph = { title: string; body: string };

function parseParagraphs(raw: string): WhatsNewParagraph[] | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : parsed?.paragraphs;
    if (!Array.isArray(arr)) return null;
    const out = arr
      .map((p: { title?: unknown; body?: unknown }) => ({
        title: String(p?.title || "").trim(),
        body: String(p?.body || "").trim(),
      }))
      .filter((p: WhatsNewParagraph) => p.title && p.body);
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/**
 * POST /api/whats-new
 * Lightweight "What's New" brief: top 5 quality tweets + mini-paragraph interpretation.
 */
export async function POST(req: NextRequest) {
  try {
    requireUserId(req);
    const body = await req.json();
    const contractAddress = String(body?.contractAddress || "").trim();
    const ticker = String(body?.ticker || "").trim();
    const projectName =
      typeof body?.projectName === "string" ? body.projectName.trim() : "";
    const chain =
      typeof body?.chain === "string" ? body.chain.trim() : "";
    const fallbackImageUrl =
      typeof body?.imageUrl === "string" ? body.imageUrl.trim() : "";

    const metaPromise = loadProjectMeta(contractAddress, chain || undefined);

    if (!ticker) {
      return NextResponse.json(
        { ok: false, error: "ticker is required" },
        { status: 400 },
      );
    }

    // market numbers and news load beside the tweet search; any one of the three is enough for a briefing
    const livePromise = loadTokenLiveContext({
      address: contractAddress,
      ticker,
      projectName: projectName || undefined,
      tweets: false,
    });

    let tweetsResult: Awaited<ReturnType<typeof getTweetsSearch>> | null = null;
    let tweetError = "";
    try {
      tweetsResult = await getTweetsSearch(
        contractAddress,
        ticker,
        projectName || undefined,
        40,
      );
      if (!tweetsResult.success && !(tweetsResult.data && tweetsResult.data.length)) {
        tweetError =
          typeof tweetsResult.error === "string"
            ? tweetsResult.error
            : tweetsResult.error?.message || "Tweet search is temporarily unavailable.";
      }
    } catch (tweetErr: any) {
      tweetError = tweetErr?.message || String(tweetErr);
    }
    if (tweetError) console.error("whats-new: tweet search failed:", tweetError);

    const live = await livePromise;
    const raw = Array.isArray(tweetsResult?.data) ? tweetsResult!.data : [];
    const top = selectTopQualityTweets(raw, 5, {
      ticker,
      projectName: projectName || undefined,
    }).map(toWhatsNewTweet);

    if (tweetError && !live.snapshot && !live.news.length) {
      return NextResponse.json(
        {
          ok: false,
          error: /timed out/i.test(tweetError)
            ? "Tweet search timed out. Please try again."
            : "Couldn't load What's New right now. Please try again.",
        },
        { status: 503 },
      );
    }

    let summary =
      "No recent posts or news were found for this ticker, so a readout is not available yet.";
    let paragraphs: WhatsNewParagraph[] = [
      {
        title: "What's happening",
        body: summary,
      },
    ];

    if (top.length > 0 || live.news.length > 0 || live.snapshot) {
      const prompt = `You are a crypto markets analyst. Write 3 to 5 mini-paragraphs on what's new with $${ticker} itself: its price action, news and community, from the live sources below.
- Lead with the market move from the DexScreener numbers (price change, volume, buy/sell balance) when they are given
- Then what the news articles report (name the outlet), then the tone of the X posts
- Use only posts and articles about $${ticker} as the subject asset; ignore ones about other tokens that merely mention $${ticker} as a chain, quote, or launch venue
- Ignore airdrop tweets entirely; do not mention airdrops in the briefing
- Interpret sentiment and notable claims (without inventing facts); flag hype, caution, or disagreement
- Do not list tweets one-by-one; synthesize them
- Do not fabricate links, prices, or partnerships that are not in the sources
- If a source is empty, skip it; never pad with generic statements

Each item needs:
- title: 2–6 words, a short label (e.g. "Market pulse", "In the news", "Community tone")
- body: 1–2 sentences

Output ONLY a JSON array, no markdown:
[{"title":"...","body":"..."}]

Project: ${projectName || ticker} ($${ticker})
${contractAddress ? `Contract: ${contractAddress}` : ""}

${formatTokenLiveContext({ ...live, tweets: top })}`;

      try {
        const completion = await client.chat.completions.create({
          model: "deepseek-chat",
          messages: [
            {
              role: "system",
              content:
                "You write concise markets social briefings as JSON mini-paragraphs. Output only the JSON array.",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.4,
          max_tokens: 550,
        });
        const text = completion.choices?.[0]?.message?.content?.trim();
        if (text) {
          const parsed = parseParagraphs(text);
          if (parsed) {
            paragraphs = parsed;
            summary = parsed.map((p) => `${p.title}: ${p.body}`).join(" ");
          } else {
            summary = text;
            paragraphs = [{ title: "What's happening", body: text }];
          }
        }
      } catch (llmErr: any) {
        console.error("whats-new: LLM failed:", llmErr?.message || llmErr);
        summary =
          "Live data was retrieved, but the AI summary could not be generated. Review the top posts and news below.";
        paragraphs = [
          {
            title: "What's happening",
            body: summary,
          },
        ];
      }
    }

    const meta = await metaPromise;
    return NextResponse.json({
      ok: true,
      summary,
      paragraphs,
      tweets: top,
      news: live.news,
      tweetsFetched: raw.length,
      metadata: {
        contractAddress,
        ticker,
        projectName: projectName || null,
        generatedAt: new Date().toISOString(),
        links: meta.links,
        imageUrl: meta.imageUrl || fallbackImageUrl || null,
      },
    });
  } catch (e: any) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    console.error("whats-new:", msg);
    const status = /x-user-id/.test(msg) ? 401 : 500;
    const safe = /x-user-id/.test(msg)
      ? "Sign in to view What's New."
      : "Couldn't load What's New right now. Please try again.";
    return NextResponse.json({ ok: false, error: safe }, { status });
  }
}
