import { getCryptoHeadlines, type NewsItem } from "@/lib/api/news";
import { USDC_BASE_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/contracts/trading";
import { getRexmarketsDetailHref } from "@/lib/rexmarkets/marketRoutes";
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
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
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

function topicOf(text: string): NewsTopic {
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

function money(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9$ ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !["that", "this", "with", "from", "have", "will", "after", "says"].includes(w));
}

function score(a: string, b: string): number {
  const A = new Set(words(a));
  let n = 0;
  for (const w of words(b)) if (A.has(w)) n += 1;
  return n;
}

function yesCents(market: Record<string, unknown>): number {
  try {
    const raw = market.outcomePrices;
    const prices = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (Array.isArray(prices) && prices[0] != null) return Math.round(parseFloat(String(prices[0])) * 100);
  } catch {
    /* fall through */
  }
  const last = parseFloat(String(market.lastTradePrice ?? ""));
  return Number.isFinite(last) ? Math.round(last * 100) : 50;
}

async function loadMarkets(): Promise<NewsMarket[]> {
  try {
    const res = await fetch(
      "https://gamma-api.polymarket.com/events?limit=40&active=true&closed=false&order=volume24hr&ascending=false",
      { cache: "no-store", signal: AbortSignal.timeout(7000) },
    );
    if (!res.ok) return [];
    const events = (await res.json()) as Record<string, unknown>[];
    const out: NewsMarket[] = [];
    for (const ev of events) {
      const markets = Array.isArray(ev.markets) ? (ev.markets as Record<string, unknown>[]) : [];
      const first = markets[0] ?? ev;
      const question = String(ev.title || first.question || "").trim();
      const slug = String(ev.slug || ev.id || "");
      if (!question || !slug) continue;
      const ends = ev.endDate ? new Date(String(ev.endDate)).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
      out.push({
        question,
        yesCents: yesCents(first),
        volume: money(Number(ev.volume24hr || ev.volume || 0)),
        ends,
        href: getRexmarketsDetailHref({ slug }, "polymarket") || `/rexmarkets/polymarket/${encodeURIComponent(slug)}`,
        provider: "polymarket",
        id: slug,
      });
    }
    return out;
  } catch {
    return [];
  }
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

function brief(item: NewsItem, market: NewsMarket | null): string[] {
  return [
    item.summary || `${item.source} is reporting this story now.`,
    market ? `The linked market prices Yes at ${market.yesCents}¢.` : "No liquid prediction market is linked yet.",
    "Ask Claw for the market read, the coins that move with it, and what would change the odds.",
  ];
}

function storyId(item: NewsItem, i: number): string {
  const base = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `${base || "story"}-${i}`;
}

export async function loadNewsroomFeed(): Promise<NewsroomFeed> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.feed;

  const google = (q: string) =>
    fetchRss(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, "Google News");

  const [crypto, world, politics, marketsNews, sports, science, poly, tokens] = await Promise.all([
    getCryptoHeadlines(12),
    google("world news"),
    google("election OR congress OR parliament"),
    google("Federal Reserve OR inflation OR oil prices"),
    google("NFL OR Premier League"),
    google("NASA OR SpaceX OR earthquake"),
    loadMarkets(),
    loadTokenPrices(TOKEN_BOOK),
  ]);

  const seen = new Set<string>();
  const items: NewsItem[] = [];
  for (const item of [...crypto, ...world, ...politics, ...marketsNews, ...sports, ...science]) {
    const key = item.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  items.sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));

  const stories: NewsStory[] = items.slice(0, 28).map((item, i) => {
    const text = `${item.title} ${item.summary ?? ""}`;
    const ranked = poly
      .map((m) => ({ m, n: score(text, m.question) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n);
    const lead = ranked[0]?.m ?? poly[i % Math.max(poly.length, 1)] ?? null;
    const extra = ranked.slice(1, 3).map((x) => x.m);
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
      cat: topicOf(text),
      src: item.source,
      time: ago(item.publishedAt),
      publishedAt: item.publishedAt,
      hot: i < 2,
      h: item.title,
      s: item.summary || item.title,
      url: item.url,
      img: imgOf(text),
      r: brief(item, lead),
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
    pulse: poly.slice(0, 8),
    movers: tokens,
  };
  cache = { at: Date.now(), feed };
  return feed;
}
