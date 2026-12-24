/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Tweet search for reports, What's New and Claw. TweetAPI (tweetapi.com, TWEETAPI_API_KEY) when its key is
 * set, else twitterapi.io (TWITTER_API_KEY). Both take X's advanced search syntax.
 */
const TWITTER_API_KEY = (process.env.TWITTER_API_KEY || "") as string;
const TWEETAPI_API_KEY = (process.env.TWEETAPI_API_KEY || "").trim();
const TWEETAPI_BASE = "https://api.tweetapi.com/tw-v2";

export interface TweetData {
  id: string;
  text: string;
  url: string;
  source: string;
  retweetCount: number;
  replyCount: number;
  likeCount: number;
  quoteCount: number;
  viewCount: number;
  bookmarkCount: number;
  createdAt: string;
  lang: string;
  isReply: boolean;
  inReplyToId?: string;
  inReplyToUserId?: string;
  inReplyToUsername?: string;
  conversationId?: string;
  isLimitedReply: boolean;
  media: {
    mediaUrl: string;
    mediaPreview: string;
  };
  tweeter: {
    userName: string;
    id: string;
    name: string;
    isBlueVerified: boolean;
    verifiedType?: string;
    publicImageUrl: string;
    coverPicture?: string;
    description: string;
    location?: string;
    followers: number;
    following: number;
    canDm: boolean;
    createdAt: string;
    favouritesCount: number;
    hasCustomTimelines: boolean;
    isTranslator: boolean;
    mediaCount: number;
    statusesCount: number;
    withheldInCountries?: string[];
    possiblySensitive: boolean;
    pinnedTweetIds?: string[];
    isAutomated: boolean;
    automatedBy?: string;
    unavailable: boolean;
    message?: string;
    unavailableReason?: string;
    username: string; // Backward compatibility alias for userName
  };
  entities: {
    hashtags: Array<{
      indices: number[];
      text: string;
    }>;
    urls: Array<{
      display_url: string;
      expanded_url: string;
      indices: number[];
      url: string;
    }>;
    user_mentions: Array<{
      id_str: string;
      name: string;
      screen_name: string;
    }>;
  };
}

function sanitizeTicker(ticker: string): string {
  return ticker.replace(/^\$+/, "").replace(/[^\w]/g, "").slice(0, 32);
}

/** Native / quote assets whose cashtag is used by every other token on that chain. */
const BASE_QUOTE_ASSETS = new Set([
  "SOL",
  "WSOL",
  "ETH",
  "WETH",
  "BTC",
  "BNB",
  "WBNB",
  "USDC",
  "USDT",
  "DAI",
  "MON",
]);

function isBaseQuoteAsset(symbol: string): boolean {
  return BASE_QUOTE_ASSETS.has(symbol.toUpperCase());
}

function buildTweetSearchQueries(
  ticker: string,
  projectName?: string,
  contractAddress?: string,
): string[] {
  const symbol = sanitizeTicker(ticker);
  const name = (projectName || "").trim();
  const queries: string[] = [];

  if (!symbol) return [];

  const spamExcl = `-airdrop -airdrops -launchpad -presale -listing -BEP20 -"fair launch" -"new gem" -"${symbol}-SOL" -"${symbol}-BEP20" -"${symbol}-ETH"`;

  if (symbol === "USDC") {
    queries.push(
      `$USDC (circle OR peg OR reserves OR depeg OR "usd coin" OR attestation) ${spamExcl} lang:en`,
    );
  } else if (symbol === "USDT") {
    queries.push(
      `$USDT (tether OR peg OR reserves OR depeg OR attestation) ${spamExcl} lang:en`,
    );
  } else if (isBaseQuoteAsset(symbol)) {
    queries.push(
      `$${symbol} (price OR etf OR staking OR staked OR validator OR chart OR tvl OR "market cap") ${spamExcl} -launched -launching lang:en`,
    );
    if (symbol === "SOL" || symbol === "WSOL") {
      queries.push(
        `("Solana" (price OR etf OR staking OR ETF)) -airdrop -airdrops lang:en`,
      );
    }
  } else {
    queries.push(`$${symbol} ${spamExcl} lang:en`);

    const nameLooksUseful =
      name.length >= 5 &&
      name.toLowerCase() !== symbol.toLowerCase() &&
      !/^0x[a-f0-9]{8,}$/i.test(name) &&
      !/^wrapped\s+/i.test(name);
    if (nameLooksUseful) {
      queries.push(
        `"${name.replace(/"/g, "")}" $${symbol} ${spamExcl} lang:en`,
      );
    }
  }

  const ca = (contractAddress || "").trim();
  if (ca.length >= 32 && ca.length <= 64 && !isBaseQuoteAsset(symbol)) {
    queries.push(`${ca} lang:en`);
  }

  return Array.from(new Set(queries));
}

function mapTweet(tweet: any): TweetData {
  const author = tweet.author || {};
  const userName = author.userName || author.username || "";

  return {
    id: tweet.id || "",
    text: tweet.text || "",
    url: tweet.url || "",
    source: tweet.source || "",
    retweetCount: tweet.retweetCount || 0,
    replyCount: tweet.replyCount || 0,
    likeCount: tweet.likeCount || 0,
    quoteCount: tweet.quoteCount || 0,
    viewCount: tweet.viewCount || 0,
    bookmarkCount: tweet.bookmarkCount || 0,
    createdAt: tweet.createdAt || tweet.created_at || "",
    lang: tweet.lang || "en",
    isReply: tweet.isReply || false,
    inReplyToId: tweet.inReplyToId,
    inReplyToUserId: tweet.inReplyToUserId,
    inReplyToUsername: tweet.inReplyToUsername,
    conversationId: tweet.conversationId,
    isLimitedReply: tweet.isLimitedReply || false,
    media: {
      mediaUrl: "",
      mediaPreview: "",
    },
    tweeter: {
      userName,
      id: author.id || "",
      name: author.name || userName,
      isBlueVerified: author.isBlueVerified || false,
      verifiedType: author.verifiedType,
      publicImageUrl: author.profilePicture || author.publicImageUrl || "",
      coverPicture: author.coverPicture,
      description: author.description || "",
      location: author.location,
      followers: author.followers || 0,
      following: author.following || 0,
      canDm: author.canDm || false,
      createdAt: author.createdAt || "",
      favouritesCount: author.favouritesCount || 0,
      hasCustomTimelines: author.hasCustomTimelines || false,
      isTranslator: author.isTranslator || false,
      mediaCount: author.mediaCount || 0,
      statusesCount: author.statusesCount || 0,
      withheldInCountries: author.withheldInCountries || [],
      possiblySensitive: author.possiblySensitive || false,
      pinnedTweetIds: author.pinnedTweetIds || [],
      isAutomated: author.isAutomated || false,
      automatedBy: author.automatedBy,
      unavailable: author.unavailable || false,
      message: author.message,
      unavailableReason: author.unavailableReason,
      username: userName,
    },
    entities: {
      hashtags: tweet.entities?.hashtags || [],
      urls: tweet.entities?.urls || [],
      user_mentions: tweet.entities?.user_mentions || [],
    },
  };
}

const TWEET_FETCH_TIMEOUT_MS = 8_000;
const TWEET_FETCH_ATTEMPTS = 2;

function tweetFetchErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : (err as { message?: string })?.message || "Tweet search unavailable";
  if (/fetch failed|ETIMEDOUT|ENOTFOUND|UND_ERR|AbortError|timeout/i.test(raw)) {
    return "Tweet search timed out. Please try again.";
  }
  // twitterapi.io billing / auth — never leak "Credits is not enough. Please recharge"
  if (
    /credit|recharge|quota|insufficient|unauthorized|forbidden|api.?key|payment|balance/i.test(
      raw,
    )
  ) {
    return "Tweet search is temporarily unavailable.";
  }
  return "Tweet search is temporarily unavailable.";
}

/** A TweetAPI tweet (tweetapi.com/docs/getting-started/tweet-object) in our shape. */
function mapTweetApiTweet(t: any): TweetData {
  const a = t?.author || {};
  const userName = a.username || "";
  return {
    id: String(t?.id || ""),
    text: t?.text || t?.fullText || "",
    url: t?.url || (userName && t?.id ? `https://x.com/${userName}/status/${t.id}` : ""),
    source: t?.source || "",
    retweetCount: t?.retweetCount || 0,
    replyCount: t?.replyCount || 0,
    likeCount: t?.likeCount || 0,
    quoteCount: t?.quoteCount || 0,
    viewCount: t?.viewCount || 0,
    bookmarkCount: t?.bookmarkCount || 0,
    createdAt: t?.createdAt || "",
    lang: t?.lang || "en",
    isReply: Boolean(t?.isReply),
    inReplyToId: t?.replyTo?.id ?? t?.replyTo?.tweetId,
    inReplyToUserId: t?.replyTo?.userId,
    inReplyToUsername: t?.replyTo?.username,
    conversationId: t?.conversationId,
    isLimitedReply: Boolean(t?.isLimitedReply),
    media: { mediaUrl: "", mediaPreview: "" },
    tweeter: {
      userName,
      id: String(a.id || ""),
      name: a.name || userName,
      isBlueVerified: Boolean(a.isBlueVerified),
      verifiedType: a.verifiedType ?? a.verificationType ?? undefined,
      publicImageUrl: a.avatar || "",
      coverPicture: a.banner ?? undefined,
      description: a.bio || "",
      location: a.location ?? undefined,
      followers: a.followerCount || 0,
      following: a.followingCount || 0,
      canDm: Boolean(a.canDm),
      createdAt: a.createdAt || "",
      favouritesCount: a.favoritesCount || 0,
      hasCustomTimelines: Boolean(a.hasCustomTimelines),
      isTranslator: Boolean(a.isTranslator),
      mediaCount: a.mediaCount || 0,
      statusesCount: a.tweetCount || 0,
      withheldInCountries: a.withheldInCountries || [],
      possiblySensitive: Boolean(a.possiblySensitive),
      pinnedTweetIds: a.pinnedTweetIds || [],
      isAutomated: Boolean(a.isAutomated),
      automatedBy: a.automatedBy ?? undefined,
      unavailable: Boolean(a.isUnavailable),
      unavailableReason: a.unavailableReason ?? undefined,
      username: userName,
    },
    entities: {
      hashtags: (t?.entities?.hashtags || []).map((h: any) => ({ indices: h.indices || [], text: h.text || "" })),
      urls: (t?.entities?.urls || []).map((u: any) => ({
        display_url: u.displayUrl || "",
        expanded_url: u.expandedUrl || "",
        indices: u.indices || [],
        url: u.url || "",
      })),
      user_mentions: (t?.entities?.userMentions || []).map((m: any) => ({
        id_str: String(m.id || ""),
        name: m.name || "",
        screen_name: m.username || "",
      })),
    },
  };
}

/** The longest TweetAPI's "search busy" / rate-limit wait we sit through (Retry-After, seconds). */
const TWEETAPI_MAX_WAIT_S = 12;
/** The same search within this time is answered from memory (search has its own per-minute limit). */
const TWEETAPI_CACHE_MS = 90_000;
const tweetApiCache = new Map<string, { at: number; tweets: TweetData[] }>();

async function tweetApiGet(path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: any }> {
  const url = `${TWEETAPI_BASE}${path}?${new URLSearchParams(params)}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: { "X-API-Key": TWEETAPI_API_KEY, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TWEET_FETCH_TIMEOUT_MS),
    });
    const json: any = await res.json().catch(() => ({}));
    // 429 RATE_LIMITED / 503 SEARCH_BUSY: wait as told, once. Quota and subscription errors don't clear.
    const wait = Number(res.headers.get("retry-after"));
    const retryable =
      (res.status === 429 && /^(RATE_LIMITED|API_KEY_RATE_LIMITED)$/.test(json?.code || "")) ||
      res.status === 503 ||
      (res.status === 429 && !json?.code);
    if (retryable && attempt < 2) {
      const s = Number.isFinite(wait) && wait > 0 ? wait : 3;
      if (s <= TWEETAPI_MAX_WAIT_S) {
        await new Promise((r) => setTimeout(r, s * 1000));
        continue;
      }
    }
    if (!res.ok) {
      console.error("tweetapi HTTP", res.status, json?.code || "", String(json?.message || "").slice(0, 200));
    }
    return { ok: res.ok, status: res.status, json };
  }
}

async function searchTweetApiOnce(
  query: string,
  queryType: "Latest" | "Top",
): Promise<{ success: boolean; tweets: TweetData[]; error?: any; status?: number }> {
  const key = `${queryType}|${query}`;
  const hit = tweetApiCache.get(key);
  if (hit && Date.now() - hit.at < TWEETAPI_CACHE_MS) return { success: true, tweets: hit.tweets };
  try {
    const { ok, status, json } = await tweetApiGet("/search", { query: query.slice(0, 512), type: queryType });
    if (!ok) {
      return { success: false, tweets: [], status, error: tweetFetchErrorMessage(json?.message || `HTTP ${status}`) };
    }
    const items: any[] = Array.isArray(json?.data) ? json.data : [];
    // Top: items are { type, content }; Latest: the tweets themselves
    const raw = items
      .map((it) => (it?.content && typeof it.content === "object" ? (it.type === "tweet" ? it.content : null) : it))
      .filter((t) => t && t.id && (t.text || t.fullText));
    const tweets = raw.map(mapTweetApiTweet);
    if (tweetApiCache.size > 500) tweetApiCache.clear();
    tweetApiCache.set(key, { at: Date.now(), tweets });
    return { success: true, tweets };
  } catch (err) {
    return { success: false, tweets: [], error: tweetFetchErrorMessage(err) };
  }
}

/**
 * Follower counts for the authors: TweetAPI's search leaves them at 0 (X sends none there), and the tweet
 * ranking and filter need them. One profile lookup for up to 100 authors.
 */
async function fillTweetApiFollowers(tweets: TweetData[]): Promise<TweetData[]> {
  const names = Array.from(
    new Set(tweets.filter((t) => !t.tweeter.followers && t.tweeter.userName).map((t) => t.tweeter.userName.toLowerCase())),
  ).slice(0, 100);
  if (!names.length) return tweets;
  try {
    // A slow profile lookup must not hold the posts themselves past the chat's wait.
    const lookup = tweetApiGet("/user/by-usernames", { usernames: names.join(",") });
    const timed = await Promise.race([
      lookup,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
    ]);
    if (!timed) return tweets;
    const { ok, json } = timed;
    if (!ok || !Array.isArray(json?.data)) return tweets;
    const byName = new Map<string, any>();
    for (const u of json.data) if (u?.username) byName.set(String(u.username).toLowerCase(), u);
    return tweets.map((t) => {
      const u = byName.get(t.tweeter.userName.toLowerCase());
      if (!u) return t;
      return {
        ...t,
        tweeter: {
          ...t.tweeter,
          followers: u.followerCount || t.tweeter.followers,
          following: u.followingCount || t.tweeter.following,
          statusesCount: u.tweetCount || t.tweeter.statusesCount,
          createdAt: u.createdAt || t.tweeter.createdAt,
          description: u.bio || t.tweeter.description,
          location: u.location ?? t.tweeter.location,
        },
      };
    });
  } catch {
    return tweets;
  }
}

async function searchTweetsOnce(
  query: string,
  queryType: "Latest" | "Top",
): Promise<{
  success: boolean;
  tweets: TweetData[];
  error?: any;
  status?: number;
}> {
  if (TWEETAPI_API_KEY) return searchTweetApiOnce(query, queryType);
  let lastError: unknown;
  for (let attempt = 1; attempt <= TWEET_FETCH_ATTEMPTS; attempt++) {
    try {
      const url = new URL(
        "https://api.twitterapi.io/twitter/tweet/advanced_search",
      );
      url.searchParams.set("query", query);
      url.searchParams.set("queryType", queryType);

      const response = await fetch(url.toString(), {
        method: "GET",
        headers: { "X-API-Key": TWITTER_API_KEY },
        cache: "no-store",
        signal: AbortSignal.timeout(TWEET_FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errorData = await response
          .json()
          .catch(() => ({ message: `HTTP ${response.status}` }));
        lastError = errorData?.message || errorData;
        console.error(
          "tweet search HTTP",
          response.status,
          typeof lastError === "string" ? lastError : JSON.stringify(lastError),
        );
        if (response.status >= 500 && attempt < TWEET_FETCH_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 300 * attempt));
          continue;
        }
        return {
          success: false,
          tweets: [],
          status: response.status,
          error: tweetFetchErrorMessage(lastError),
        };
      }

      const json: any = await response.json();
      const tweetsArray: any[] = Array.isArray(json.tweets)
        ? json.tweets
        : Array.isArray(json.data)
          ? json.data
          : [];

      return { success: true, tweets: tweetsArray.map(mapTweet) };
    } catch (err) {
      lastError = err;
      if (attempt < TWEET_FETCH_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  }

  return {
    success: false,
    tweets: [],
    error: tweetFetchErrorMessage(lastError),
  };
}

function mergeTweets(groups: TweetData[][]): TweetData[] {
  const seen = new Set<string>();
  const out: TweetData[] = [];
  for (const group of groups) {
    for (const tweet of group) {
      const key = tweet.id || `${tweet.tweeter?.userName}:${tweet.text?.slice(0, 48)}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(tweet);
    }
  }
  return out;
}

export async function getTweetsSearch(
  contractAddress: string,
  ticker: string,
  projectName?: string,
  topN: number = 40
): Promise<{
  success: boolean;
  data?: TweetData[];
  error?: any;
  status?: number;
}> {
  if (!TWEETAPI_API_KEY && !TWITTER_API_KEY) {
    throw new Error("TWEETAPI_API_KEY or TWITTER_API_KEY must be set in environment variables");
  }

  const queries = buildTweetSearchQueries(ticker, projectName, contractAddress);
  if (!queries.length) {
    return { success: false, data: [], error: "Missing ticker for tweet search" };
  }

  try {
    const collected: TweetData[][] = [];
    let lastError: any;
    let lastStatus: number | undefined;

    // The ticker, name and contract searches do not depend on each other. Running them together
    // is what What's New waits on; one slow query no longer holds the others.
    const latest = await Promise.all(queries.map((query) => searchTweetsOnce(query, "Latest")));
    for (const result of latest) {
      if (!result.success) {
        lastError = result.error;
        lastStatus = result.status;
        continue;
      }
      if (result.tweets.length) collected.push(result.tweets);
    }

    if (mergeTweets(collected).length < 8 && !/timed out/i.test(String(lastError || ""))) {
      const topResult = await searchTweetsOnce(queries[0], "Top");
      if (topResult.success && topResult.tweets.length) {
        collected.push(topResult.tweets);
      } else if (!topResult.success) {
        lastError = lastError || topResult.error;
        lastStatus = lastStatus ?? topResult.status;
      }
    }

    let data = mergeTweets(collected).slice(0, topN);
    if (TWEETAPI_API_KEY) data = await fillTweetApiFollowers(data);
    if (data.length > 0) {
      return { success: true, data };
    }

    if (lastError) {
      return { success: false, data: [], error: lastError, status: lastStatus };
    }

    return {
      success: true,
      data: [],
      error: "No tweets found for the given criteria",
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Unknown error" };
  }
}
