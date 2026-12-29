export type StackTheme = {
  name: string;
  bg: string;
  panel: string;
  line: string;
  text: string;
  mute: string;
  accent: string;
  ink: string;
  up: string;
  down: string;
  font: "ui" | "display" | "serif" | "mono";
  head: "ui" | "display" | "serif" | "mono";
  radius: number;
  density: "comfy" | "dense";
  glass?: boolean;
};

const FONTS = {
  ui: "'Instrument Sans',system-ui,sans-serif",
  display: "'Archivo',system-ui,sans-serif",
  serif: "'Iowan Old Style','Palatino Linotype',Georgia,serif",
  mono: "'JetBrains Mono',ui-monospace,monospace",
};

export const STACK_THEME_TOKENS: Record<string, StackTheme> = {
  raptor: { name: "Raptor Gold", bg: "#0B0A09", panel: "#151311", line: "rgba(255,236,205,.09)", text: "#F5EFE6", mute: "#9C9488", accent: "#FFB800", ink: "#1A1200", up: "#45E3A3", down: "#FF5C5C", font: "ui", head: "display", radius: 16, density: "comfy" },
  pro: { name: "Pro Trader", bg: "#05060A", panel: "#0C0E14", line: "rgba(255,255,255,.07)", text: "#E7EAF0", mute: "#767E90", accent: "#4C8DFF", ink: "#FFFFFF", up: "#1FD69A", down: "#F2465C", font: "ui", head: "ui", radius: 6, density: "dense" },
  amber: { name: "Amber Terminal", bg: "#000000", panel: "#070604", line: "rgba(255,170,0,.2)", text: "#FFB547", mute: "#A97A33", accent: "#FF8A00", ink: "#000000", up: "#4BE36B", down: "#FF4A3D", font: "mono", head: "mono", radius: 0, density: "dense" },
  glass: { name: "Midnight Glass", bg: "#070A1C", panel: "rgba(255,255,255,.045)", line: "rgba(170,180,255,.14)", text: "#EEF0FF", mute: "#8F95BC", accent: "#8F7BFF", ink: "#FFFFFF", up: "#4BE3B0", down: "#FF6B8B", font: "ui", head: "display", radius: 20, density: "comfy", glass: true },
  paper: { name: "Paper Desk", bg: "#F2EEE6", panel: "#FFFDF8", line: "rgba(40,28,12,.13)", text: "#17130E", mute: "#6E655A", accent: "#C8102E", ink: "#FFFFFF", up: "#0B8A5C", down: "#C8102E", font: "ui", head: "serif", radius: 4, density: "comfy" },
};

export function themeOf(theme: string, customTheme: unknown): StackTheme {
  const base = STACK_THEME_TOKENS[theme] ?? STACK_THEME_TOKENS.raptor;
  if (theme === "custom" && customTheme && typeof customTheme === "object") {
    return { ...base, ...(customTheme as Partial<StackTheme>), name: (customTheme as { name?: string }).name || "Custom theme" };
  }
  return base;
}

export function themeVars(t: StackTheme): string {
  const d = t.density === "dense";
  return `--tm-bg:${t.bg};--tm-panel:${t.panel};--tm-line:${t.line};--tm-text:${t.text};--tm-mute:${t.mute};--tm-ac:${t.accent};--tm-ink:${t.ink};--tm-up:${t.up};--tm-down:${t.down};--tm-font:${FONTS[t.font]};--tm-head:${FONTS[t.head]};--tm-num:${FONTS.mono};--tm-r:${t.radius}px;--tm-gap:${d ? 6 : 12}px;--tm-pad:${d ? 10 : 16}px;--tm-fs:${d ? 12.5 : 13.5}px;--tm-tint:${/^#(F|E|D)/i.test(t.bg) ? 7 : 22}%`;
}

export function themeStyle(t: StackTheme): Record<string, string> {
  const style: Record<string, string> = {};
  for (const part of themeVars(t).split(";")) {
    const i = part.indexOf(":");
    if (i > 0) style[part.slice(0, i)] = part.slice(i + 1);
  }
  return style;
}

export function parseTheme(json: unknown): Partial<StackTheme> {
  const o = (typeof json === "string" ? JSON.parse(json) : json) as Record<string, unknown>;
  const hex = (v: unknown) => typeof v === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(v.trim());
  const t: Partial<StackTheme> = {};
  (["bg", "panel", "line", "text", "mute", "accent", "ink", "up", "down"] as const).forEach((k) => {
    if (hex(o[k])) t[k] = String(o[k]).trim();
  });
  if (o.font === "ui" || o.font === "display" || o.font === "serif" || o.font === "mono") t.font = o.font;
  if (o.head === "ui" || o.head === "display" || o.head === "serif" || o.head === "mono") t.head = o.head;
  if (Number.isFinite(Number(o.radius))) t.radius = Math.max(0, Math.min(28, Number(o.radius)));
  if (o.density === "dense" || o.density === "comfy") t.density = o.density;
  if (typeof o.name === "string") t.name = o.name.slice(0, 32);
  if (!t.bg || !t.text || !t.accent) throw new Error("A theme needs at least bg, text and accent colours.");
  return t;
}
