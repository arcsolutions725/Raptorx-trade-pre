export const NEWS_TOPICS = [
  ["all", "All news"],
  ["politics", "Politics"],
  ["geopolitics", "Geopolitics"],
  ["science", "Science"],
  ["tech", "Tech"],
  ["culture", "Culture"],
  ["us-sports", "American Sports"],
  ["world-sports", "World Sports"],
  ["geography", "Geography"],
  ["weird", "UFO & Weird"],
  ["us-finance", "American Finance"],
  ["world-finance", "World Finance"],
] as const;

export type NewsTopic = (typeof NEWS_TOPICS)[number][0];

export type NewsMarket = {
  question: string;
  yesCents: number;
  volume: string;
  ends: string;
  href: string;
  provider: "polymarket" | "kalshi" | "limitless" | "myriad" | "predictfun";
  id: string;
};

export type NewsToken = {
  symbol: string;
  name: string;
  address: string | null;
  priceUsd: number | null;
  changePct: number | null;
  kind: "crypto" | "stock";
};

export type NewsStory = {
  id: string;
  cat: NewsTopic;
  src: string;
  time: string;
  publishedAt: string;
  hot: boolean;
  h: string;
  s: string;
  url: string;
  img: string | null;
  r: string[];
  m: NewsMarket | null;
  p: NewsMarket[];
  crypto: NewsToken[];
  stocks: NewsToken[];
};

export type NewsroomFeed = {
  stories: NewsStory[];
  topics: { id: NewsTopic; label: string; count: number }[];
  pulse: NewsMarket[];
  movers: NewsToken[];
};
