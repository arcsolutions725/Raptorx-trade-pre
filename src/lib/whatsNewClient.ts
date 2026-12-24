import type { WhatsNewResult } from "@/components/ui/modal/WhatsNewContent";

type WhatsNewPayload = {
  ok?: boolean;
  error?: string;
  type?: string;
  summary?: string;
  paragraphs?: WhatsNewResult["paragraphs"];
  tweets?: WhatsNewResult["tweets"];
  news?: WhatsNewResult["news"];
  metadata?: WhatsNewResult["metadata"];
};

function toResult(json: WhatsNewPayload): WhatsNewResult {
  return {
    summary: String(json.summary || ""),
    paragraphs: Array.isArray(json.paragraphs) ? json.paragraphs : undefined,
    tweets: Array.isArray(json.tweets) ? json.tweets : [],
    news: Array.isArray(json.news) ? json.news : [],
    metadata: json.metadata,
  };
}

/**
 * Reads a What's New response. The posts arrive first, then the AI readout.
 * A plain JSON error (sign-in, bad request) is still accepted.
 */
export async function readWhatsNewResponse(
  res: Response,
  onTweets?: (partial: WhatsNewResult) => void,
): Promise<WhatsNewResult> {
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("ndjson")) {
    const json = (await res.json().catch(() => ({}))) as WhatsNewPayload;
    if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return toResult(json);
  }
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: WhatsNewResult | null = null;

  const take = (line: string) => {
    const text = line.trim();
    if (!text) return;
    const json = JSON.parse(text) as WhatsNewPayload;
    if (json.ok === false || json.type === "error") {
      throw new Error(json.error || "Couldn't load What's New right now. Please try again.");
    }
    if (json.type === "tweets") {
      onTweets?.(toResult(json));
      return;
    }
    if (json.type === "done" || json.ok) done = toResult(json);
  };

  while (true) {
    const { value, done: eof } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !eof });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) take(line);
    if (eof) break;
  }
  if (buffer.trim()) take(buffer);
  if (!done) throw new Error("Couldn't load What's New right now. Please try again.");
  return done;
}
