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

export const STACK_WIDGETS: { t: StackWidgetType; name: string; w: number; h: number }[] = [
  { t: "header", name: "Stack header", w: 12, h: 2 },
  { t: "chart", name: "Price chart", w: 8, h: 4 },
  { t: "watchlist", name: "Watchlist", w: 4, h: 4 },
  { t: "markets", name: "Prediction markets", w: 6, h: 4 },
  { t: "ticket", name: "Order ticket", w: 4, h: 4 },
  { t: "positions", name: "Positions & PNL", w: 6, h: 4 },
  { t: "performance", name: "Performance", w: 6, h: 3 },
  { t: "allocation", name: "Allocation", w: 4, h: 3 },
  { t: "movers", name: "Movers heatmap", w: 6, h: 3 },
  { t: "news", name: "News feed", w: 6, h: 4 },
  { t: "research", name: "Research", w: 6, h: 4 },
  { t: "claw", name: "Claw insight", w: 6, h: 3 },
  { t: "text", name: "Text note", w: 4, h: 2 },
  { t: "image", name: "Image", w: 4, h: 3 },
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
  layout: StackWidget[];
}[] = [
  {
    id: "trader",
    name: "Trader Terminal",
    note: "Chart, ticket, watchlist and positions",
    layout: [w("header", 12, 2, 1), w("chart", 8, 4, 2), w("ticket", 4, 4, 3), w("watchlist", 4, 4, 4), w("positions", 8, 4, 5)],
  },
  {
    id: "research",
    name: "Research Desk",
    note: "Thesis, news, research and Claw",
    layout: [w("header", 12, 2, 1), w("research", 7, 4, 2), w("claw", 5, 4, 3), w("news", 12, 4, 4)],
  },
  {
    id: "prediction",
    name: "Prediction Desk",
    note: "Markets, ticket and news",
    layout: [w("header", 12, 2, 1), w("markets", 8, 5, 2), w("ticket", 4, 5, 3), w("news", 12, 3, 4)],
  },
  {
    id: "meme",
    name: "Memecoin Trenches",
    note: "Movers, watchlist and chart",
    layout: [w("header", 12, 2, 1), w("movers", 12, 3, 2), w("chart", 8, 4, 3), w("watchlist", 4, 4, 4)],
  },
  {
    id: "portfolio",
    name: "Portfolio Showcase",
    note: "Performance, allocation and positions",
    layout: [w("header", 12, 2, 1), w("performance", 8, 3, 2), w("allocation", 4, 3, 3), w("positions", 12, 4, 4)],
  },
  {
    id: "blank",
    name: "Blank canvas",
    note: "Start with an empty terminal",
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
