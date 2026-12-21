/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * "In short" for reports written before the generator opened "What It Is" with its own "**In short:**"
 * line (lib/reportStyle.ts). DeepSeek writes the line once from the report and its market data; it is
 * saved into the report text, so the reader (lib/reportToc.ts) picks it up from then on.
 */
import OpenAI from "openai";
import { prisma } from "@/lib/prisma";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { IN_SHORT_FILLER, REPORT_IN_SHORT_RULE } from "@/lib/reportStyle";

const IN_SHORT_LINE = /^\s*(?:\*\*|__)?\s*in short\s*(?::\s*(?:\*\*|__)|(?:\*\*|__)\s*:|:)\s*(.+)$/im;
const WHAT_IT_IS = /^#{1,3}\s*(?:\d+\.\s*)?(?:\*\*)?what\s+it\s+is\b.*$/im;
const MAX_REPORT_CHARS = 12_000;

let client: OpenAI | null = null;
const deepseek = () =>
  (client ??= new OpenAI({ baseURL: "https://api.deepseek.com", apiKey: process.env.DEEPSEEK_API_KEY }));

/** One write per report at a time on this instance. */
const inFlight = new Map<string, Promise<string | null>>();

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** The live numbers the line may quote (DexScreener pair stored with the report). */
function marketFacts(dexData: any) {
  const pair = Array.isArray(dexData?.pairs) ? dexData.pairs[0] : Array.isArray(dexData) ? dexData[0] : dexData?.pair ?? dexData;
  if (!pair || typeof pair !== "object") return null;
  const created = num(pair.pairCreatedAt);
  return {
    priceUsd: num(pair.priceUsd),
    marketCapUsd: num(pair.marketCap) ?? num(pair.fdv),
    change24hPct: num(pair.priceChange?.h24),
    change6hPct: num(pair.priceChange?.h6),
    volume24hUsd: num(pair.volume?.h24),
    liquidityUsd: num(pair.liquidity?.usd),
    buys24h: num(pair.txns?.h24?.buys),
    sells24h: num(pair.txns?.h24?.sells),
    pairAgeDays: created ? Math.round((Date.now() - created) / 86_400_000) : undefined,
  };
}

/** The model's answer → the sentence(s) to show, or null when it is filler or malformed. */
export function cleanInShort(raw: string): string | null {
  const text = raw
    .trim()
    .replace(/^["'“]|["'”]$/g, "")
    .replace(/^\s*(?:\*\*|__)?\s*in short\s*:?\s*(?:\*\*|__)?\s*:?\s*/i, "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s+[—–]\s+|—/g, ", ")
    .replace(/~\s?\$/g, "about $")
    .trim();
  if (text.length < 40 || text.length > 420) return null;
  if (IN_SHORT_FILLER.test(text)) return null;
  return text;
}

/** The report text with the line as the first line of "What It Is" (else of its first section). */
export function withInShort(content: string, line: string): string {
  const entry = `**In short:** ${line}`;
  const at = content.match(WHAT_IT_IS) ?? content.match(/^#{2,3}\s+.+$/m);
  if (!at || at.index == null) return `${entry}\n\n${content}`;
  const end = at.index + at[0].length;
  return `${content.slice(0, end)}\n\n${entry}${content.slice(end)}`;
}

async function writeInShort(report: { ticker: string; projectName: string | null; content: string; dexData: unknown }) {
  if (!process.env.DEEPSEEK_API_KEY) return null;
  const facts = marketFacts(report.dexData);
  const res = await deepseek().chat.completions.create({
    model: DEFAULT_CHAT_MODEL,
    temperature: 0.4,
    max_tokens: 160,
    messages: [
      {
        role: "system",
        content: `You write the "In short" TL;DR at the top of a crypto token research report. Reply with only the line's text, no label, no quotes, no markdown.\n${REPORT_IN_SHORT_RULE.replace(
          /^Start this section with one line that begins exactly with "\*\*In short:\*\*", followed by/,
          "Write",
        )}\nUse only facts from the report and the market data below; quote numbers as "$3.6M", "+12%".`,
      },
      {
        role: "user",
        content: `Token: ${report.ticker}${report.projectName ? ` (${report.projectName})` : ""}\nMarket data now: ${facts ? JSON.stringify(facts) : "not available"}\n\nReport:\n${report.content.slice(0, MAX_REPORT_CHARS)}`,
      },
    ],
  });
  return cleanInShort(res.choices?.[0]?.message?.content ?? "");
}

/**
 * The report's "In short": the saved line, else a new one written and saved now (the report's
 * "Updated" time stays as it was). Null when there is no report or nothing good could be written.
 */
export async function ensureReportInShort(reportId: string): Promise<string | null> {
  const running = inFlight.get(reportId);
  if (running) return running;
  const job = (async () => {
    const user = await prisma.report.findUnique({ where: { id: reportId } });
    const system = user ? null : await prisma.systemReport.findUnique({ where: { id: reportId } });
    const report = user ?? system;
    if (!report?.content) return null;
    if ("reportType" in report && report.reportType !== "crypto") return null;

    const saved = report.content.match(IN_SHORT_LINE)?.[1]?.trim();
    if (saved) return saved;

    const line = await writeInShort(report);
    if (!line) return null;
    // only if the report wasn't regenerated meanwhile (its content and time are what was read)
    const where = { id: reportId, updatedAt: report.updatedAt };
    const data = { content: withInShort(report.content, line), updatedAt: report.updatedAt };
    if (user) await prisma.report.updateMany({ where, data });
    else await prisma.systemReport.updateMany({ where, data });
    return line;
  })().finally(() => inFlight.delete(reportId));
  inFlight.set(reportId, job);
  return job;
}
