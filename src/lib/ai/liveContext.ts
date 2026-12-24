/**
 * The live context every AI answer about a token draws on: DexScreener's market numbers, the best recent X
 * posts (lib/api/tweet), and web news (lib/api/news). Each source is capped in time and may come back empty;
 * an answer never waits on a slow one.
 */
import { fetchBaseTokenSnapshot, type DexTokenSnapshot } from "@/lib/ai/tools/crypto/dexToken";
import { getTweetsSearch } from "@/lib/api/tweet";
import { selectTopQualityTweets, toWhatsNewTweet, formatTweetsForPrompt, type WhatsNewTweet } from "@/lib/api/tweetQuality";
import { getTokenNews, searchNews, getMarketNews, formatNewsForPrompt, type NewsItem } from "@/lib/api/news";

export type TokenLiveContext = {
  snapshot: DexTokenSnapshot | null;
  tweets: WhatsNewTweet[];
  news: NewsItem[];
  /** True when the X search failed or ran out of time, so an empty list is not "nobody posted". */
  tweetsMissed?: boolean;
};

export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

export async function loadTokenLiveContext(opts: {
  address?: string | null;
  ticker?: string | null;
  projectName?: string | null;
  /** Already fetched by the caller. */
  snapshot?: DexTokenSnapshot | null;
  tweets?: boolean;
  news?: boolean;
  tweetCount?: number;
}): Promise<TokenLiveContext> {
  const address = (opts.address ?? "").trim();
  const snapshotP =
    opts.snapshot !== undefined
      ? Promise.resolve(opts.snapshot)
      : /^0x[a-fA-F0-9]{40}$/.test(address)
        ? within(fetchBaseTokenSnapshot(address), 7_000, null)
        : Promise.resolve(null);
  // the ticker and name for the searches: DexScreener's when the caller has none
  const named = async () => {
    const s = opts.ticker ? null : await snapshotP;
    return {
      ticker: (opts.ticker || s?.symbol || "").replace(/^\$/, "").trim(),
      projectName: (opts.projectName || s?.name || "").trim(),
    };
  };
  const tweetsP =
    opts.tweets === false
      ? Promise.resolve({ tweets: [] as WhatsNewTweet[], missed: false })
      : within(
          (async () => {
            const { ticker, projectName } = await named();
            if (!ticker) return { tweets: [] as WhatsNewTweet[], missed: false };
            const res = await getTweetsSearch(address, ticker, projectName || undefined, 40);
            const raw = res.success && Array.isArray(res.data) ? res.data : [];
            const tweets = selectTopQualityTweets(raw, opts.tweetCount ?? 6, {
              ticker,
              projectName: projectName || undefined,
            }).map(toWhatsNewTweet);
            return { tweets, missed: !res.success && tweets.length === 0 };
          })(),
          22_000,
          { tweets: [] as WhatsNewTweet[], missed: true },
        );
  const newsP =
    opts.news === false
      ? Promise.resolve([] as NewsItem[])
      : within(
          (async () => {
            const { ticker, projectName } = await named();
            return ticker || projectName ? getTokenNews({ ticker, projectName }, { limit: 6 }) : [];
          })(),
          8_000,
          [] as NewsItem[],
        );
  const [snapshot, tweetLoad, news] = await Promise.all([snapshotP, tweetsP, newsP]);
  return { snapshot, tweets: tweetLoad.tweets, news, tweetsMissed: tweetLoad.missed };
}

const usd = (n?: number) =>
  n === undefined || !Number.isFinite(n)
    ? "n/a"
    : n >= 1e9
      ? `$${(n / 1e9).toFixed(2)}B`
      : n >= 1e6
        ? `$${(n / 1e6).toFixed(2)}M`
        : n >= 1e3
          ? `$${(n / 1e3).toFixed(1)}K`
          : n >= 1
            ? `$${n.toFixed(2)}`
            : `$${n.toPrecision(4)}`;
const pct = (n?: number) => (n === undefined || !Number.isFinite(n) ? "n/a" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);

export function formatSnapshotForPrompt(s: DexTokenSnapshot): string {
  const age = s.pairCreatedAt ? Math.max(0, Math.round((Date.now() - s.pairCreatedAt) / 86_400_000)) : undefined;
  return [
    `- Token: ${s.name} ($${s.symbol}) on Base, contract ${s.tokenAddress}`,
    `- Price: ${usd(s.priceUsd)} | Market cap: ${usd(s.marketCap)} | FDV: ${usd(s.fdv)} | Liquidity: ${usd(s.liquidityUsd)}`,
    `- Price change: 5m ${pct(s.priceChange?.m5)}, 1h ${pct(s.priceChange?.h1)}, 6h ${pct(s.priceChange?.h6)}, 24h ${pct(s.priceChange?.h24)}`,
    `- Volume: 5m ${usd(s.volume?.m5)}, 1h ${usd(s.volume?.h1)}, 6h ${usd(s.volume?.h6)}, 24h ${usd(s.volume?.h24)}`,
    `- 24h trades: ${s.txns24h?.buys ?? "n/a"} buys / ${s.txns24h?.sells ?? "n/a"} sells`,
    `- Main pool: ${s.dexId ?? "n/a"} ${s.symbol}/${s.quoteSymbol ?? "?"}${age !== undefined ? `, ${age} days old` : ""}, ${s.pairsOnBase ?? 1} pool(s) on Base${s.pairUrl ? ` (${s.pairUrl})` : ""}`,
    s.websites?.length ? `- Website: ${Array.from(new Set(s.websites)).join(", ")}` : "",
    s.socials?.length ? `- Socials: ${s.socials.map((x) => `${x.type} ${x.url}`).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The context as prompt sections; a source with nothing says so, so the model doesn't invent it. */
export function formatTokenLiveContext(
  ctx: TokenLiveContext,
  opts: { snapshot?: boolean; tweets?: boolean } = {},
): string {
  const parts: string[] = [];
  if (opts.snapshot !== false && ctx.snapshot) {
    parts.push(`### Live market data (DexScreener, just now)\n${formatSnapshotForPrompt(ctx.snapshot)}`);
  }
  if (opts.tweets !== false) {
    const xLine = ctx.tweets.length
      ? formatTweetsForPrompt(ctx.tweets)
      : ctx.tweetsMissed
        ? "The live X search did not finish. Do not treat that as proof that nobody posted."
        : "The live X search returned no on-topic posts this time.";
    parts.push(`### Latest X posts (live, ranked by quality)\n${xLine}`);
  }
  parts.push(`### Web news (recent articles)\n${formatNewsForPrompt(ctx.news)}`);
  return parts.join("\n\n");
}

/** News for a question that isn't about one token (macro, sports, politics, a protocol). */
export function loadQuestionNews(question: string): Promise<NewsItem[]> {
  return within(searchNews(question, { limit: 6 }), 7_000, []);
}

/** News about the prediction market on screen, plus the angle of the follow-up question. */
export function loadMarketNews(marketTitle: string, question: string): Promise<NewsItem[]> {
  return within(getMarketNews(marketTitle, question, { limit: 8 }), 8_000, []);
}

export const LIVE_SOURCES_RULES = `### Using live sources
- DexScreener numbers are current: quote them as facts with their timeframe.
- X posts and news articles are what people and the press are saying now: use them for news, catalysts, sentiment and "what's new". Credit them ("per @handle", "Cointelegraph reports").
- Only cite links that appear in the live sources or the user's message. News links may be cited as Markdown links.
- Sources can disagree or be promotional: weigh them, flag hype, and never present a single post's claim as confirmed fact.`;
