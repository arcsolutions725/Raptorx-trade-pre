/**
 * Web news for the AI answers (Claw, reports, What's New) and the newsroom.
 * Primary source is Webz.io when WEBZ_API_TOKEN is set. Google News, Bing News,
 * and the crypto RSS feeds remain the fallback. Every item must name the token
 * or the question's subject, since a news search for a short ticker returns unrelated articles.
 */

import { searchWebzNews, webzConfigured } from "./webz";

export type NewsItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  summary?: string;
  image?: string;
  category?: string;
  country?: string;
};

const TIMEOUT_MS = 5_000;
const CACHE_MS = 10 * 60_000;
const UA = "Mozilla/5.0 (compatible; RaptorXBot/1.0; +https://raptorx.trade)";
const CRYPTO_FEEDS = [
  { url: "https://cointelegraph.com/rss", source: "Cointelegraph" },
  { url: "https://decrypt.co/feed", source: "Decrypt" },
  { url: "https://www.theblock.co/rss.xml", source: "The Block" },
];

const cache = new Map<string, { at: number; items: NewsItem[] }>();

async function cached(key: string, load: () => Promise<NewsItem[]>): Promise<NewsItem[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;
  const items = await load().catch(() => [] as NewsItem[]);
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), items });
  return items;
}

async function fetchText(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/rss+xml, application/xml, text/xml" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? await res.text() : "";
  } catch {
    return "";
  }
}

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Bing wraps each link in a click tracker; the article's own URL is its `url` parameter. */
function articleUrl(link: string): string {
  try {
    const u = new URL(link);
    if (/bing\.com$/i.test(u.hostname) && u.searchParams.get("url")) return u.searchParams.get("url")!;
  } catch {
    /* keep as is */
  }
  return link;
}

function parseRss(xml: string, fallbackSource: string): NewsItem[] {
  const out: NewsItem[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const tag = (name: string) => it.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1] ?? "";
    const title = decode(tag("title"));
    const url = articleUrl(decode(tag("link")));
    const date = new Date(decode(tag("pubDate")));
    if (!title || !/^https?:\/\//.test(url) || Number.isNaN(date.getTime())) continue;
    let source = decode(tag("News:Source") || tag("source")) || fallbackSource;
    let cleanTitle = title;
    // Google News titles end with " - Source"
    const dash = title.lastIndexOf(" - ");
    if (fallbackSource === "Google News" && dash > 20) {
      source = source === "Google News" ? title.slice(dash + 3) : source;
      cleanTitle = title.slice(0, dash);
    }
    const summary = decode(tag("description")).slice(0, 280);
    out.push({
      title: cleanTitle,
      url,
      source,
      publishedAt: date.toISOString(),
      ...(summary && summary !== cleanTitle ? { summary } : {}),
    });
  }
  return out;
}

/** English titles only: a mostly non-Latin or accented title is a foreign-language edition. */
const FOREIGN_WORDS =
  /\b(el|la|los|las|del|y|pero|sube|baja|und|der|die|das|mit|ist|le|les|des|et|une|para|com|não|em|il|di|che|dan|yang)\b/gi;
const isEnglish = (s: string) =>
  (s.match(/[^\x00-\x7F’‘“”–—…]/g)?.length ?? 0) <= Math.max(1, s.length * 0.03) &&
  (s.match(FOREIGN_WORDS)?.length ?? 0) < 2;

const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function bingSearch(query: string): Promise<NewsItem[]> {
  return cached(`bing|${query}`, async () =>
    parseRss(
      await fetchText(
        `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=en-US&setlang=en-US&cc=US`,
      ),
      "Bing News",
    ),
  );
}

function googleSearch(query: string, days: number): Promise<NewsItem[]> {
  return cached(`google|${query}|${days}`, async () =>
    parseRss(
      await fetchText(
        `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${days}d`)}&hl=en-US&gl=US&ceid=US:en`,
      ),
      "Google News",
    ),
  );
}

async function searchSources(query: string, days: number, size: number): Promise<NewsItem[]> {
  if (webzConfigured()) {
    const found = await searchWebzNews(query, { days: Math.min(days, 31), size });
    if (found.length) return found;
  }
  const [bing, google] = await Promise.all([bingSearch(query), googleSearch(query, days)]);
  return [...bing, ...google];
}

function cryptoFeeds(): Promise<NewsItem[]> {
  return cached("feeds", async () =>
    (await Promise.all(CRYPTO_FEEDS.map(async (f) => parseRss(await fetchText(f.url), f.source)))).flat(),
  );
}

function finish(items: NewsItem[], keep: (it: NewsItem) => boolean, days: number, limit: number): NewsItem[] {
  const since = Date.now() - days * 86_400_000;
  const seen = new Set<string>();
  return items
    .filter((it) => Date.parse(it.publishedAt) >= since && isEnglish(it.title) && keep(it))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((it) => {
      const k = normTitle(it.title).slice(0, 80);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Recent news naming the token: its project name (any case) or its ticker ($AERO, or AERO in capitals). */
export async function getTokenNews(
  asset: { ticker?: string; projectName?: string },
  opts: { days?: number; limit?: number } = {},
): Promise<NewsItem[]> {
  const days = opts.days ?? 90;
  const limit = opts.limit ?? 8;
  const ticker = (asset.ticker ?? "").replace(/^\$/, "").trim();
  const name = (asset.projectName ?? "").trim();
  const tests: RegExp[] = [];
  if (name.length >= 3 && name.toUpperCase() !== ticker.toUpperCase()) tests.push(new RegExp(`\\b${escapeRe(name)}\\b`, "i"));
  if (ticker.length >= 2) tests.push(new RegExp(`\\$${escapeRe(ticker)}\\b`, "i"));
  if (ticker.length >= 3) tests.push(new RegExp(`\\b${escapeRe(ticker.toUpperCase())}\\b`));
  // "Aerodrome" for Aerodrome Finance, in an article that also names the ticker or Base. Not when the short
  // name is the ticker itself ("Virtual" for VIRTUAL), an everyday word.
  const core = name.replace(/\s+(finance|protocol|token|coin|network|labs|ai|dao|exchange|swap)$/i, "").trim();
  const coreTest =
    core !== name && core.length >= 5 && core.toUpperCase() !== ticker.toUpperCase()
      ? new RegExp(`\\b${escapeRe(core)}\\b`)
      : null;
  const CRYPTO_RE = ticker.length >= 3 ? new RegExp(`\\b(${escapeRe(ticker)}|Base)\\b`, "i") : /\bBase\b/;
  if (!tests.length) return [];
  // "Aerodrome Finance AERO" finds what `"Aerodrome Finance" crypto` misses and the other way round
  const queries =
    name.length >= 3
      ? [`${name} ${ticker}`.trim(), `"${name}" crypto`, ...(coreTest ? [`${core} ${ticker} crypto`] : [])]
      : [`$${ticker} crypto`, `${ticker} token crypto`];
  const webzQuery =
    name.length >= 3 ? `("${name}"${ticker ? ` OR ${ticker}` : ""})` : ticker ? `(${ticker} OR "$${ticker}") crypto` : "";
  const webz = webzQuery && webzConfigured() ? await searchWebzNews(webzQuery, { days: Math.min(days, 31), size: Math.max(limit * 3, 12) }) : [];
  const all = webz.length
    ? webz
    : (await Promise.all([...queries.map(bingSearch), googleSearch(queries[0], days), cryptoFeeds()])).flat();
  const picked = finish(
    all,
    (it) => {
      const text = `${it.title} ${it.summary ?? ""}`;
      return tests.some((re) => re.test(text)) || Boolean(coreTest?.test(text) && CRYPTO_RE.test(text));
    },
    days,
    limit,
  );
  if (picked.length || !webz.length) return picked;
  const fallback = (await Promise.all([...queries.map(bingSearch), googleSearch(queries[0], days), cryptoFeeds()])).flat();
  return finish(fallback, (it) => {
    const text = `${it.title} ${it.summary ?? ""}`;
    return tests.some((re) => re.test(text)) || Boolean(coreTest?.test(text) && CRYPTO_RE.test(text));
  }, days, limit);
}

const STOP = new Set(
  "a an and are as at be but by can could did do does for from get give has have how i in into is it its latest me my new news of on or please show should tell than that the their them then there these this to today up us was what whats when where which who why will with would you your about any anything happening going current recent right now explain".split(
    " ",
  ),
);

/**
 * Recent news for a free-form question: its main words searched, and an article kept only when it names most
 * of them, so a vague question gets no news rather than unrelated news.
 */
export async function searchNews(question: string, opts: { days?: number; limit?: number } = {}): Promise<NewsItem[]> {
  const days = opts.days ?? 14;
  const limit = opts.limit ?? 6;
  const words = Array.from(
    new Set(
      question
        .replace(/https?:\/\/\S+/g, " ")
        .replace(/[^\p{L}\p{N}$#.\- ]+/gu, " ")
        .split(/\s+/)
        .map((w) => w.replace(/^[.\-]+|[.\-]+$/g, ""))
        .filter((w) => w.length >= 2 && !STOP.has(w.toLowerCase())),
    ),
  ).slice(0, 8);
  if (!words.length) return [];
  const query = words.join(" ");
  const need = words.length <= 2 ? words.length : Math.ceil(words.length * 0.5);
  const tests = words.map((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(w)}`, "iu"));
  const keep = (it: NewsItem) => {
    const text = `${it.title} ${it.summary ?? ""}`;
    return tests.filter((re) => re.test(text)).length >= need;
  };
  const picked = finish(await searchSources(query, days, Math.max(limit * 3, 12)), keep, days, limit);
  if (picked.length || !webzConfigured()) return picked;
  const rss = (await Promise.all([bingSearch(query), googleSearch(query, days)])).flat();
  return finish(rss, keep, days, limit);
}

/** Words that name the venue or the bet, not the event a prediction market is about. */
const MARKET_STOP = new Set(
  "will wins win won market markets polymarket kalshi limitless myriad predict prediction yes no outcome outcomes odds price chance".split(
    " ",
  ),
);

function newsWords(text: string, extraStop?: Set<string>): string[] {
  return Array.from(
    new Set(
      text
        .replace(/https?:\/\/\S+/g, " ")
        .replace(/[^\p{L}\p{N}$#.\- ]+/gu, " ")
        .split(/\s+/)
        .map((w) => w.replace(/^[.\-]+|[.\-]+$/g, ""))
        .filter((w) => w.length >= 2 && !STOP.has(w.toLowerCase()) && !extraStop?.has(w.toLowerCase())),
    ),
  );
}

/**
 * Recent news about a prediction market: the market's title searched, and an article kept only when it names
 * most of the title's subject words. A follow-up question's own words are searched alongside the title so a
 * specific angle ("when is the convention") finds the articles about it.
 */
export async function getMarketNews(
  marketTitle: string,
  question = "",
  opts: { days?: number; limit?: number } = {},
): Promise<NewsItem[]> {
  const days = opts.days ?? 21;
  const limit = opts.limit ?? 8;
  const subject = newsWords(marketTitle, MARKET_STOP).slice(0, 8);
  if (!subject.length) return searchNews(question || marketTitle, { days, limit });
  const extra = newsWords(question, MARKET_STOP)
    .filter((w) => !subject.some((s) => s.toLowerCase() === w.toLowerCase()))
    .slice(0, 4);
  const titleQuery = subject.join(" ");
  const focusQuery = extra.length ? `${titleQuery} ${extra.join(" ")}` : "";
  const queries = focusQuery ? [titleQuery, focusQuery] : [titleQuery];
  const query = queries.join(" ");
  const need = subject.length <= 2 ? subject.length : 2;
  // "Democratic" in the title should still match an article that says "Democrats"
  const tests = subject.map((w) => {
    const stem = w.replace(/(ics|ic|es|s)$/i, "");
    const base = stem.length >= 4 ? stem : w;
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(base)}`, "iu");
  });
  const keep = (it: NewsItem) => {
    const text = `${it.title} ${it.summary ?? ""}`;
    return tests.filter((re) => re.test(text)).length >= need;
  };
  const picked = finish(await searchSources(query, days, Math.max(limit * 3, 12)), keep, days, limit);
  if (picked.length || !webzConfigured()) return picked;
  const rss = (await Promise.all(queries.flatMap((q) => [bingSearch(q), googleSearch(q, days)]))).flat();
  return finish(rss, keep, days, limit);
}

/** Today's crypto headlines, for market-wide questions. */
export async function getCryptoHeadlines(limit = 8): Promise<NewsItem[]> {
  if (webzConfigured()) {
    const found = await searchWebzNews("(bitcoin OR ethereum OR crypto)", { days: 2, size: Math.max(limit, 8) });
    const picked = finish(found, () => true, 2, limit);
    if (picked.length) return picked;
  }
  return finish(await cryptoFeeds(), () => true, 2, limit);
}

export function formatNewsForPrompt(items: NewsItem[]): string {
  if (!items.length) return "No recent news articles found.";
  return items
    .map((n, i) => {
      const day = n.publishedAt.slice(0, 10);
      return `${i + 1}. [${n.title}](${n.url}) (${n.source}, ${day})${n.summary ? `\n   ${n.summary}` : ""}`;
    })
    .join("\n");
}
