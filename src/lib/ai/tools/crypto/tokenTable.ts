/**
 * Ready-made table cells for Claw's token lists, so the model copies display values instead of
 * formatting raw numbers: a logo + symbol cell, compact money ($122K, $1.2M) and plain-decimal prices.
 */
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { NO_LOGO_SRC, thumbUrl } from "@/lib/thumb";
import { SECTOR_LABEL } from "./tokenSectors";
import type { TopTokenRow } from "./topTokens";

const UNITS: [number, string][] = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

/** $122K, $1.2M, $2.98B; under $1,000 with cents. */
export function compactUsd(v: number | undefined): string | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  for (let i = UNITS.length - 1; i >= 0; i--) {
    const [size, unit] = UNITS[i];
    const next = UNITS[i - 1];
    if (a < size || (next && a >= next[0])) continue;
    const n = a / size;
    const text = trim(n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0));
    // 999.6K rounds to 1000K: show the next unit instead.
    if (Number(text) >= 1000 && next) return `${sign}$${trim((a / next[0]).toFixed(2))}${next[1]}`;
    return `${sign}$${text}${unit}`;
  }
  return `${sign}$${a.toFixed(2)}`;
}

/** Four significant digits, never in e-notation: $0.0000001501, $0.3091, $1,560.25. */
export function priceUsd(v: number | undefined): string | undefined {
  if (v == null || !Number.isFinite(v) || v < 0) return undefined;
  if (v >= 1) return `$${v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 2 : 4 })}`;
  if (v === 0) return "$0";
  const decimals = Math.min(20, Math.max(4, 3 - Math.floor(Math.log10(v))));
  return `$${trim(v.toFixed(decimals))}`;
}

const pct = (v: number | undefined) =>
  v == null || !Number.isFinite(v) ? undefined : `${v > 0 ? "+" : ""}${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

const age = (days: number | undefined) => (days == null ? undefined : days < 1 ? "<1d" : `${days}d`);

/**
 * Markdown for the Token cell: a small logo (claw-md renders alt "logo" as an icon; the title is the
 * symbol, for the monogram when there's no logo or it fails to load) and the symbol.
 */
function tokenCell(r: TopTokenRow): string {
  const symbol = r.symbol.replace(/[|[\]\\"]/g, "");
  const logo = r.logo || dexScreenerTokenImageUrl("base", r.tokenAddress);
  const src =
    logo && /^https?:\/\//i.test(logo)
      ? thumbUrl(logo, 40).replace(/[()\s"]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)
      : NO_LOGO_SRC;
  return `![logo](${src} "${symbol}") ${symbol}`;
}

/** One table row as the model should print it; Market Cap comes right after the token. */
export function tableRow(r: TopTokenRow, opts: { sector?: boolean } = {}) {
  return {
    rank: r.rank,
    token: tokenCell(r),
    name: r.name,
    ...(opts.sector && r.sector ? { sector: SECTOR_LABEL[r.sector] } : {}),
    // 0 is the screener's "unknown"
    marketCap: (r.marketCap ? compactUsd(r.marketCap) : undefined) ?? "—",
    price: priceUsd(r.priceUsd) ?? "—",
    change24h: pct(r.priceChange24h) ?? "—",
    volume24h: compactUsd(r.volume24h) ?? "—",
    liquidity: compactUsd(r.liquidityUsd) ?? "—",
    age: age(r.ageDays) ?? "—",
  };
}
