"use client";

/* eslint-disable @next/next/no-img-element */

/**
 * Token search shared by the header search (UniversalSearch) and the RexScreener list's own search box
 * (TokenSearchBar): the lookup (POST /api/trending search on Base, ticker or pasted address), and the
 * token row's look (logo, symbol, name · chain, price, 24h change). Row styles: `.rx-us-row` in
 * styles/pages/universal-search.css.
 */
import { useState } from "react";
import type { Chain, TrendingToken } from "@/hooks/useTrendingTokens";
import { isBaseToken, isEvmContractAddress } from "@/lib/rexscreenerRoutes";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { searchOrder } from "@/lib/tokenSearchQuality";
import {
  chainBadgeFor,
  monogramBackground,
  monogramOf,
  pct24h,
} from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";

/* ---------------- query ---------------- */

export const TOKEN_TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-_.]{0,78}$/;

/** What a typed text searches for: a pasted contract address, a ticker / name (2+ characters), or nothing. */
export function tokenQueryOf(raw: string): { type: "ticker" | "address"; query: string } | null {
  const q = raw.trim();
  if (!q) return null;
  if (isEvmContractAddress(q)) return { type: "address", query: q };
  // part of an address: nothing to search until the whole address is pasted
  if (/^0x[0-9a-f]{6,}$/i.test(q)) return null;
  const ticker = q.replace(/^\$/, "").trim();
  return ticker.length >= 2 && TOKEN_TICKER_RE.test(ticker) ? { type: "ticker", query: ticker } : null;
}

/** react-query key for a token search; the header and the list share the cache. */
export const tokenSearchKey = (type: "ticker" | "address" | null, query: string) =>
  ["universal-search", "tokens", type, query] as const;

/* ---------------- data ---------------- */

function extractTokens(payload: unknown): TrendingToken[] {
  const p = payload as { items?: unknown; result?: unknown } | null;
  const rows = Array.isArray(p?.items)
    ? p.items
    : Array.isArray(p?.result)
      ? p.result
      : Array.isArray(payload)
        ? payload
        : [];
  return (rows as unknown[]).filter(
    (x): x is TrendingToken => !!x && typeof x === "object",
  );
}

/** A row we can link to: a token on Base. */
export const tokenUsable = (t: TrendingToken): boolean => isBaseToken(t);

export const tokenKey = (t: TrendingToken): string => `tok:base:${(t.tokenAddress ?? "").trim().toLowerCase()}`;

async function postTokenSearch(
  chain: Chain,
  query: string,
  type: "ticker" | "address",
  signal?: AbortSignal,
): Promise<TrendingToken[]> {
  const res = await fetch("/api/trending", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    signal,
    body: JSON.stringify({
      limit: 10,
      offset: 0,
      chain,
      sort_by: "v24hUSD",
      sort_type: "desc",
      min_liquidity: 100,
      ui_amount_mode: "scaled",
      verified_only: false,
      search_query: query,
      search_type: type,
    }),
  });
  if (!res.ok) throw new Error(`Token search failed (${res.status})`);
  return extractTokens(await res.json());
}

/**
 * Tokens on Base (the only chain RaptorX lists), real coins only (the server drops copies, dust and fake
 * Bitcoins: lib/tokenSearchQuality). Order: a big coin's main token first ("btc" → cbBTC), then an exact
 * ticker, then by 24h volume.
 */
export async function searchTokens(
  type: "ticker" | "address",
  query: string,
  signal?: AbortSignal,
): Promise<TrendingToken[]> {
  const seen = new Set<string>();
  const rows: TrendingToken[] = [];
  for (const t of await postTokenSearch("base", query, type, signal)) {
    if (!tokenUsable(t)) continue;
    const k = tokenKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(t);
  }
  return type === "address" ? rows : searchOrder(rows, query);
}

/* ---------------- formatting ---------------- */

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/** $1,830 · $0.4415 · $0.0₆1234 (tiny prices keep 4 significant digits without an exponent). */
export function formatTokenPrice(v?: number): string | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  if (v >= 1) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (v >= 0.0001) {
    return `$${v.toLocaleString("en-US", { minimumSignificantDigits: 4, maximumSignificantDigits: 4 })}`;
  }
  const zeros = Math.ceil(-Math.log10(v)) - 1;
  const digits = String(Math.round(v * 10 ** (zeros + 4)))
    .slice(0, 4)
    .replace(/0+$/, "") || "0";
  const sub = String(zeros)
    .split("")
    .map((d) => SUBSCRIPT[Number(d)])
    .join("");
  return `$0.0${sub}${digits}`;
}

export function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/**
 * Token logo when the API has one, then DexScreener's image for the address, otherwise initials on a stable
 * muted colour (same rule as the screener).
 */
export function TokenAvatar({ token }: { token: TrendingToken }) {
  const sources = [
    typeof token.logo === "string" ? token.logo.trim() : "",
    dexScreenerTokenImageUrl(token.chainId, token.tokenAddress) ?? "",
  ].filter((s, i, all) => s && all.indexOf(s) === i);
  const [failures, setFailures] = useState(0);
  const logo = sources[failures] ?? "";
  const showLogo = !!logo;
  const label = token.symbol || token.name || "?";
  return (
    <span
      className="rx-avatar rx-avatar--token rx-us-ava"
      style={{
        background: showLogo
          ? "var(--rx-surface-3)"
          : monogramBackground(token.tokenAddress || label),
      }}
      aria-hidden="true"
    >
      {showLogo ? (
        <img
          key={logo}
          className="rx-avatar__img"
          src={logo}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailures((n) => n + 1)}
        />
      ) : (
        monogramOf(label)
      )}
    </span>
  );
}

/** The inside of a token result row: logo, symbol and name · chain, price and 24h change. `q` is highlighted. */
export function TokenRowBody({ token: t, q }: { token: TrendingToken; q: string }) {
  const symbol = (t.symbol || t.name || "Token").trim();
  const name = (t.name || "").trim();
  const chain = chainBadgeFor(t.chainId).label;
  const price = formatTokenPrice(t.usdPrice);
  const chg = pct24h(t.pricePercentChange);
  const hq = q.replace(/^\$/, "").toLowerCase();
  return (
    <>
      <TokenAvatar token={t} />
      <span className="rx-us-main">
        <b>
          <Highlight text={symbol} q={hq} />
        </b>
        <span>
          {name ? (
            <>
              <Highlight text={name} q={hq} /> · {chain}
            </>
          ) : (
            chain
          )}
        </span>
      </span>
      {price || chg != null ? (
        <span className="rx-us-meta rx-num">
          {price ? <span>{price}</span> : null}
          {chg != null ? (
            <small className={chg >= 0 ? "up" : "down"}>
              <span aria-hidden="true">{chg >= 0 ? "▲" : "▼"}</span>
              <span className="sr-only">{chg >= 0 ? "up" : "down"}</span> {Math.abs(chg).toFixed(2)}%
            </small>
          ) : null}
        </span>
      ) : null}
    </>
  );
}
