import type { NewsItem } from "./news";

const BASE = "https://api.webz.io";

type WebzPost = {
  title?: string;
  url?: string;
  published?: string;
  summary?: string;
  text?: string;
  categories?: string[];
  thread?: {
    site?: string;
    site_title?: string;
    country?: string;
    main_image?: string;
  };
};

type WebzResponse = {
  posts?: WebzPost[];
};

export function webzConfigured(): boolean {
  return Boolean(process.env.WEBZ_API_TOKEN?.trim());
}

let nextAt = 0;
let chain: Promise<void> = Promise.resolve();

function pace(): Promise<void> {
  const run = chain.then(async () => {
    const wait = nextAt - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    nextAt = Date.now() + 1100;
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function mapWebzPost(post: WebzPost): NewsItem | null {
  const title = (post.title || "").replace(/\s+/g, " ").trim();
  const url = post.url || "";
  const published = post.published ? new Date(post.published) : null;
  if (!title || !/^https?:\/\//.test(url) || !published || Number.isNaN(published.getTime())) return null;
  const summary = (post.summary || post.text || "").replace(/\s+/g, " ").trim().slice(0, 280);
  const image = post.thread?.main_image || "";
  const source = (post.thread?.site_title || post.thread?.site || "News").replace(/\s+/g, " ").trim();
  return {
    title,
    url,
    source,
    publishedAt: published.toISOString(),
    ...(summary && summary !== title ? { summary } : {}),
    ...(/^https?:\/\//.test(image) ? { image } : {}),
    ...(post.categories?.[0] ? { category: post.categories[0] } : {}),
    ...(post.thread?.country ? { country: post.thread.country } : {}),
  };
}

function withEnglish(query: string): string {
  const q = query.replace(/\s+/g, " ").trim();
  return /\blanguage:/i.test(q) ? q : `${q} language:english`.trim();
}

/** Recent English news from Webz.io. Empty when the token is missing or the request fails. */
export async function searchWebzNews(
  query: string,
  opts: { days?: number; size?: number } = {},
): Promise<NewsItem[]> {
  const token = process.env.WEBZ_API_TOKEN?.trim();
  if (!token) return [];
  const days = Math.max(1, Math.min(opts.days ?? 3, 31));
  const size = Math.max(1, Math.min(opts.size ?? 20, 100));
  const url = new URL(`${BASE}/api/news`);
  url.searchParams.set("q", withEnglish(query));
  url.searchParams.set("ts", String(Date.now() - days * 86_400_000));
  url.searchParams.set("size", String(size));
  url.searchParams.set("sort", "published");
  url.searchParams.set("order", "desc");
  try {
    await pace();
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as WebzResponse;
    return (data.posts ?? []).map(mapWebzPost).filter((item): item is NewsItem => Boolean(item));
  } catch {
    return [];
  }
}
