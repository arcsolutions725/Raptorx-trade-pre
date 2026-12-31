export type StackWidgetType =
  | "header"
  | "chart"
  | "watchlist"
  | "markets"
  | "ticket"
  | "positions"
  | "performance"
  | "allocation"
  | "movers"
  | "news"
  | "research"
  | "claw"
  | "text"
  | "image";

export type StackWidget = {
  id: string;
  t: StackWidgetType;
  w: number;
  h: number;
  o?: Record<string, unknown>;
};

export type StackItem =
  | { kind: "m"; question: string; href?: string; yesCents?: number }
  | { kind: "t"; symbol: string; address?: string | null };

export type StackThemeId = "raptor" | "pro" | "amber" | "glass" | "paper" | "custom";

export const STACK_THEMES: Record<Exclude<StackThemeId, "custom">, { name: string; note: string }> = {
  raptor: { name: "Raptor Gold", note: "Warm RaptorX dark with gold" },
  pro: { name: "Pro Trader", note: "Dense trading desk, sharp and fast" },
  amber: { name: "Amber Terminal", note: "Classic amber-on-black terminal" },
  glass: { name: "Midnight Glass", note: "Deep navy with frosted panels" },
  paper: { name: "Paper Desk", note: "Light editorial research desk" },
};

export const STACK_WIDGETS: { t: StackWidgetType; name: string; desc: string; w: number; h: number }[] = [
  { t: "header", name: "Stack header", desc: "Name, thesis and performance", w: 12, h: 2 },
  { t: "chart", name: "Price chart", desc: "Live chart for one token", w: 8, h: 5 },
  { t: "watchlist", name: "Watchlist", desc: "Tokens with 1-click Buy/Sell", w: 4, h: 5 },
  { t: "markets", name: "Prediction markets", desc: "Odds with 1-click Yes/No", w: 6, h: 4 },
  { t: "ticket", name: "Order ticket", desc: "Buy or sell anything in the Stack", w: 4, h: 5 },
  { t: "positions", name: "Positions & PNL", desc: "Every position and its PNL", w: 8, h: 4 },
  { t: "performance", name: "Performance", desc: "PNL curve, today / week / all", w: 6, h: 4 },
  { t: "allocation", name: "Allocation", desc: "Where the money sits", w: 4, h: 4 },
  { t: "movers", name: "Movers heatmap", desc: "Tokens coloured by move", w: 6, h: 3 },
  { t: "news", name: "News feed", desc: "Headlines that move this Stack", w: 6, h: 4 },
  { t: "research", name: "Research", desc: "Your published articles", w: 6, h: 4 },
  { t: "claw", name: "Claw insight", desc: "AI read on the Stack today", w: 6, h: 3 },
  { t: "text", name: "Text note", desc: "A note, rules or disclaimer", w: 6, h: 2 },
  { t: "image", name: "Image", desc: "Your photo, or one Claw picks", w: 6, h: 3 },
];

const w = (t: StackWidgetType, width: number, height: number, i: number): StackWidget => ({
  id: `${t}-${i}`,
  t,
  w: width,
  h: height,
});

export const STACK_TEMPLATES: {
  id: string;
  name: string;
  note: string;
  theme: Exclude<StackThemeId, "custom">;
  layout: StackWidget[];
}[] = [
  {
    id: "trader",
    name: "Trader Terminal",
    note: "Chart-first desk with ticket and watchlist",
    theme: "pro",
    layout: [w("chart", 8, 6, 1), w("watchlist", 4, 6, 2), w("positions", 8, 4, 3), w("ticket", 4, 5, 4), w("movers", 8, 3, 5), w("markets", 4, 4, 6)],
  },
  {
    id: "research",
    name: "Research Desk",
    note: "Thesis, research and the markets behind it",
    theme: "paper",
    layout: [w("header", 12, 2, 1), w("research", 8, 6, 2), w("claw", 4, 3, 3), w("markets", 4, 4, 4), w("news", 6, 4, 5), w("performance", 6, 4, 6)],
  },
  {
    id: "prediction",
    name: "Prediction Desk",
    note: "Odds-first board with 1-click Yes/No",
    theme: "raptor",
    layout: [w("header", 12, 2, 1), w("markets", 8, 5, 2), w("ticket", 4, 5, 3), w("news", 6, 4, 4), w("performance", 6, 4, 5)],
  },
  {
    id: "meme",
    name: "Memecoin Trenches",
    note: "Movers, fast ticket and live chart",
    theme: "amber",
    layout: [w("movers", 8, 3, 1), w("ticket", 4, 5, 2), w("chart", 8, 4, 3), w("watchlist", 4, 4, 4), w("news", 8, 3, 5)],
  },
  {
    id: "portfolio",
    name: "Portfolio Showcase",
    note: "Performance, allocation and positions",
    theme: "glass",
    layout: [w("header", 12, 2, 1), w("performance", 8, 4, 2), w("allocation", 4, 4, 3), w("positions", 12, 4, 4), w("research", 6, 4, 5), w("claw", 6, 3, 6)],
  },
  {
    id: "blank",
    name: "Blank canvas",
    note: "Start empty and drag in widgets",
    theme: "raptor",
    layout: [w("header", 12, 2, 1)],
  },
];

export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "stack";
}

export function publishChecks(input: {
  name: string;
  slug: string;
  thesis: string;
  why: string;
  items: StackItem[];
  layout: StackWidget[];
}): { id: string; label: string; ok: boolean }[] {
  return [
    { id: "name", label: "Stack name", ok: input.name.trim().length >= 3 },
    { id: "slug", label: "Web address", ok: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug) },
    { id: "thesis", label: "One-line thesis", ok: input.thesis.trim().length >= 8 },
    { id: "why", label: "Why you built it", ok: input.why.trim().length >= 20 },
    { id: "trade", label: "Something to trade", ok: input.items.length > 0 },
    { id: "widget", label: "At least one widget", ok: input.layout.length > 0 },
  ];
}
