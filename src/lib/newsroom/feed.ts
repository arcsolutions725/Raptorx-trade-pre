import { getCryptoHeadlines, type NewsItem } from "@/lib/api/news";
import { searchWebzNews, webzConfigured } from "@/lib/api/webz";
import { USDC_BASE_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/contracts/trading";
import {
  loadNewsroomMarketPool,
  mapLimit,
  marketScore,
  pulseFromPool,
  closestMarketForStory,
  rankMarketsForStory,
  searchNewsroomMarkets,
  searchQueryFromStory,
  venueLabel,
} from "./markets";
import { NEWS_TOPICS, type NewsMarket, type NewsStory, type NewsToken, type NewsroomFeed, type NewsTopic } from "./types";

const UA = "Mozilla/5.0 (compatible; RaptorXBot/1.0; +https://raptorx.trade)";
const CACHE_MS = 8 * 60_000;
let cache: { at: number; feed: NewsroomFeed } | null = null;

const TOPIC_RULES: { cat: NewsTopic; re: RegExp }[] = [
  { cat: "weird", re: /\b(ufo|uap|alien|unexplained)\b/i },
  { cat: "us-sports", re: /\b(nfl|nba|mlb|nhl|super bowl|chiefs|yankees|cowboys)\b/i },
  { cat: "world-sports", re: /\b(fifa|premier league|arsenal|champions league|olympic)\b/i },
  { cat: "science", re: /\b(nasa|spacex|starship|climate|vaccine|physics)\b/i },
  { cat: "tech", re: /\b(nvidia|apple|google|microsoft|ai |chip|gpu|openai)\b/i },
  { cat: "culture", re: /\b(oscar|box office|movie|music|celebrity)\b/i },
  { cat: "geography", re: /\b(earthquake|eruption|volcano|iceland|flood)\b/i },
  { cat: "geopolitics", re: /\b(war|nato|ukraine|israel|china|taiwan|red sea|sanction)\b/i },
  { cat: "politics", re: /\b(election|senate|congress|president|vote|parliament|eu )\b/i },
  { cat: "us-finance", re: /\b(fed|cpi|treasury|wall street|nasdaq|s&p|etf|bitcoin etf)\b/i },
  { cat: "world-finance", re: /\b(ecb|boj|imf|oil|brent|gold|inflation)\b/i },
];

const TOKEN_BOOK: NewsToken[] = [
  { symbol: "ETH", name: "Ether", address: WETH_BASE_ADDRESS, priceUsd: null, changePct: null, kind: "crypto" },
  { symbol: "USDC", name: "USD Coin", address: USDC_BASE_ADDRESS, priceUsd: 1, changePct: 0, kind: "crypto" },
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", priceUsd: null, changePct: null, kind: "crypto" },
  { symbol: "AERO", name: "Aerodrome", address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", priceUsd: null, changePct: null, kind: "crypto" },
  { symbol: "DEGEN", name: "Degen", address: "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", priceUsd: null, changePct: null, kind: "crypto" },
];

const STOCK_WORDS: { symbol: string; re: RegExp }[] = [
  { symbol: "NVDA", re: /\bnvidia\b/i },
  { symbol: "AAPL", re: /\bapple\b/i },
  { symbol: "GOOGL", re: /\b(google|alphabet)\b/i },
  { symbol: "META", re: /\bmeta\b/i },
  { symbol: "TSLA", re: /\btesla\b/i },
  { symbol: "MSTR", re: /\bmicrostrategy\b/i },
];

const IMG_RULES: { re: RegExp; src: string }[] = [
  { re: /\barsenal\b/i, src: "/news/arsenal.webp" },
  { re: /\b(boj|bank of japan)\b/i, src: "/news/boj.webp" },
  { re: /\b(brent|oil)\b/i, src: "/news/brent.webp" },
  { re: /\bchiefs\b/i, src: "/news/chiefs.webp" },
  { re: /\belection\b/i, src: "/news/election.webp" },
  { re: /\betf\b/i, src: "/news/etf.webp" },
  { re: /\b(eu |european union|ecb)\b/i, src: "/news/eu.webp" },
  { re: /\b(fed|federal reserve)\b/i, src: "/news/fed.webp" },
  { re: /\bgold\b/i, src: "/news/gold.webp" },
  { re: /\biceland\b/i, src: "/news/iceland.webp" },
  { re: /\bnvidia\b/i, src: "/news/nvda.webp" },
  { re: /\boscar/i, src: "/news/oscars.webp" },
  { re: /\b(spacex|starship)\b/i, src: "/news/spacex.webp" },
  { re: /\b(ufo|uap|alien)\b/i, src: "/news/uap.webp" },
];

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

function parseRss(xml: string, fallback: string): NewsItem[] {
  const out: NewsItem[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const tag = (name: string) => it.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1] ?? "";
    let title = decode(tag("title"));
    const url = decode(tag("link"));
    const date = new Date(decode(tag("pubDate")));
    if (!title || !/^https?:\/\//.test(url) || Number.isNaN(date.getTime())) continue;
    let source = decode(tag("source")) || fallback;
    const dash = title.lastIndexOf(" - ");
    if (dash > 20) {
      source = title.slice(dash + 3) || source;
      title = title.slice(0, dash);
    }
    out.push({
      title,
      url,
      source,
      publishedAt: date.toISOString(),
      summary: decode(tag("description")).slice(0, 280) || undefined,
    });
  }
  return out;
}

async function fetchRss(url: string, source: string): Promise<NewsItem[]> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/rss+xml, application/xml, text/xml" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    return parseRss(await res.text(), source);
  } catch {
    return [];
  }
}

function topicOf(text: string, item?: NewsItem): NewsTopic {
  const category = (item?.category || "").toLowerCase();
  if (category.includes("sport")) return /\b(nfl|nba|mlb|nhl|super bowl|chiefs|yankees|cowboys)\b/i.test(text) ? "us-sports" : "world-sports";
  if (category.includes("war") || category.includes("unrest")) return "geopolitics";
  if (category.includes("politic")) return "politics";
  if (category.includes("science") || category.includes("technolog")) return /\b(nasa|spacex|starship|climate|vaccine|physics)\b/i.test(text) ? "science" : "tech";
  if (category.includes("disaster") || category.includes("weather") || category.includes("environment")) return "geography";
  if (category.includes("arts") || category.includes("culture") || category.includes("entertainment") || category.includes("lifestyle")) return "culture";
  if (category.includes("economy") || category.includes("business") || category.includes("finance")) {
    return item?.country === "US" || /\b(fed|cpi|treasury|wall street|nasdaq|s&p)\b/i.test(text) ? "us-finance" : "world-finance";
  }
  for (const rule of TOPIC_RULES) if (rule.re.test(text)) return rule.cat;
  return "world-finance";
}

function imgOf(text: string): string | null {
  return IMG_RULES.find((r) => r.re.test(text))?.src ?? null;
}

function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

async function loadTokenPrices(tokens: NewsToken[]): Promise<NewsToken[]> {
  const addrs = tokens.map((t) => t.address).filter(Boolean) as string[];
  if (!addrs.length) return tokens;
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${addrs.join(",")}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return tokens;
    const data = (await res.json()) as { pairs?: { baseToken?: { address?: string }; priceUsd?: string; priceChange?: { h24?: number } }[] };
    const byAddr = new Map<string, { price: number; chg: number }>();
    for (const p of data.pairs ?? []) {
      const addr = p.baseToken?.address?.toLowerCase();
      if (!addr || byAddr.has(addr)) continue;
      byAddr.set(addr, { price: Number(p.priceUsd) || 0, chg: Number(p.priceChange?.h24) || 0 });
    }
    return tokens.map((t) => {
      const hit = t.address ? byAddr.get(t.address.toLowerCase()) : undefined;
      return hit ? { ...t, priceUsd: hit.price || t.priceUsd, changePct: hit.chg } : t;
    });
  } catch {
    return tokens;
  }
}

function brief(item: NewsItem, market: NewsMarket | null, coins: NewsToken[]): string[] {
  const summary = (item.summary ? decode(item.summary) : "") || `${item.source} is reporting this story now.`;
  const lines = [summary];
  if (market) {
    const no = 100 - market.yesCents;
    const yesPay = market.yesCents > 0 ? Math.round(((100 - market.yesCents) / market.yesCents) * 100) : 0;
    lines.push(`${venueLabel(market.provider)} prices Yes at ${market.yesCents}¢ on “${market.question}” (${market.volume}, ends ${market.ends}).`);
    lines.push(`Yes at ${market.yesCents}¢ returns about ${yesPay}% if it happens. No at ${no}¢ is the other side of the same market.`);
  } else {
    lines.push("No liquid prediction market is linked yet, so the trade is the coins and the next headline.");
  }
  if (coins.length) {
    lines.push(
      `Coins moving with this story: ${coins
        .map((t) => `${t.symbol}${t.priceUsd != null ? ` $${t.priceUsd.toFixed(2)}` : ""}${t.changePct != null ? ` ${t.changePct >= 0 ? "+" : ""}${t.changePct.toFixed(1)}%` : ""}`)
        .join(", ")}.`,
    );
  }
  lines.push("Watch the market rules and the next update from the source. The contract settles on its exact wording, not on the headline.");
  return lines;
}

function storyId(item: NewsItem, i: number): string {
  const base = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `${base || "story"}-${i}`;
}

const NEWSROOM_QUERIES: [string, number][] = [
  ["language:english", 24],
  ['(category:politics OR category:"war, conflict and unrest") language:english', 10],
  ['(category:"economy, business and finance" OR bitcoin OR ethereum OR crypto) language:english', 12],
  ['(category:sport OR category:"science and technology" OR category:"disaster and accident" OR category:"arts, culture and entertainment") language:english', 12],
];

async function loadHeadlineItems(): Promise<NewsItem[]> {
  if (webzConfigured()) {
    const found: NewsItem[] = [];
    for (const [query, size] of NEWSROOM_QUERIES) {
      found.push(...(await searchWebzNews(query, { days: 2, size })));
    }
    if (found.length) return found;
  }
  const google = (q: string) =>
    fetchRss(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, "Google News");
  const [crypto, world, politics, marketsNews, sports, science] = await Promise.all([
    getCryptoHeadlines(12),
    google("world news"),
    google("election OR congress OR parliament"),
    google("Federal Reserve OR inflation OR oil prices"),
    google("NFL OR Premier League"),
    google("NASA OR SpaceX OR earthquake"),
  ]);
  return [...crypto, ...world, ...politics, ...marketsNews, ...sports, ...science];
}

export async function loadNewsroomFeed(): Promise<NewsroomFeed> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.feed;

  const [headlines, pool, tokens] = await Promise.all([
    loadHeadlineItems(),
    loadNewsroomMarketPool(),
    loadTokenPrices(TOKEN_BOOK),
  ]);

  const seen = new Set<string>();
  const items: NewsItem[] = [];
  for (const item of headlines) {
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  items.sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));

  const stories: NewsStory[] = await mapLimit(items.slice(0, 28), 4, async (item, i) => {
    const title = decode(item.title);
    const summary = item.summary ? decode(item.summary) : "";
    const text = `${title} ${summary}`;
    let ranked = rankMarketsForStory(text, pool);
    let found: NewsMarket[] = [];
    if (!ranked.length || marketScore(text, ranked[0].question) < 2) {
      found = await searchNewsroomMarkets(searchQueryFromStory(text) || item.title);
      ranked = rankMarketsForStory(text, [...found, ...pool]);
    }
    const lead = ranked[0] ?? closestMarketForStory(text, [...found, ...pool]);
    const extra = ranked.filter((m) => m.id !== lead?.id || m.provider !== lead.provider).slice(0, 2);
    const cryptoHits = tokens.filter((t) => new RegExp(`\\b${t.symbol}\\b`, "i").test(text) || (t.symbol === "ETH" && /\b(ether|ethereum)\b/i.test(text)) || (t.symbol === "cbBTC" && /\bbitcoin\b/i.test(text)));
    const stockHits: NewsToken[] = STOCK_WORDS.filter((s) => s.re.test(text)).map((s) => ({
      symbol: s.symbol,
      name: s.symbol,
      address: null,
      priceUsd: null,
      changePct: null,
      kind: "stock",
    }));
    return {
      id: storyId(item, i),
      cat: topicOf(text, item),
      src: item.source,
      time: ago(item.publishedAt),
      publishedAt: item.publishedAt,
      hot: i < 2,
      h: title,
      s: summary && summary !== title ? summary : title,
      url: item.url,
      img: item.image || imgOf(text),
      r: brief(item, lead, cryptoHits.length ? cryptoHits : tokens.slice(0, 2)),
      m: lead,
      p: extra,
      crypto: cryptoHits.length ? cryptoHits : tokens.slice(0, 2),
      stocks: stockHits,
    };
  });

  const topics = NEWS_TOPICS.map(([id, label]) => ({
    id,
    label,
    count: id === "all" ? stories.length : stories.filter((s) => s.cat === id).length,
  }));

  const feed: NewsroomFeed = {
    stories,
    topics,
    pulse: pulseFromPool(pool),
    movers: tokens,
  };
  cache = { at: Date.now(), feed };
  return feed;
}
