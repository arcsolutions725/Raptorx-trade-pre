/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TrendingToken } from "@/hooks/useTrendingTokens";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import {
  change24h,
  dedupeTokens,
  tokenKey,
} from "./exchangeData";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function monogramBackground(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 38% 34%)`;
}

/** Token logo (list logo, else DexScreener's icon, else initials) with the Base badge. */
export function ExchangeTokenLogo({ token, size = 34 }: { token: TrendingToken; size?: number }) {
  const constructed = dexScreenerTokenImageUrl(token.chainId || "base", token.tokenAddress);
  const first = token.logo || constructed;
  const [src, setSrc] = useState(first);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc(first);
    setFailed(false);
  }, [first]);
  const sym = (token.symbol || "?").replace(/^\$/, "");
  const show = !!src && !failed;
  const isBase = (token.chainId || "base").toLowerCase() === "base";
  return (
    <span
      className="rx-avatar rx-avatar--token ex-logo"
      style={{ width: size, height: size, background: show ? "var(--rx-surface-3)" : monogramBackground(sym) }}
    >
      {show ? (
        <img
          className="ex-logo__img"
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          onError={() => {
            if (constructed && src !== constructed) setSrc(constructed);
            else setFailed(true);
          }}
        />
      ) : (
        <small aria-hidden="true">{sym.slice(0, 2).toUpperCase()}</small>
      )}
      {isBase ? (
        <span className="rx-avatar__chain" title="Base">
          <img src="/images/brands/base.webp" alt="" width={12} height={12} />
        </span>
      ) : null}
    </span>
  );
}

const SUB = "₀₁₂₃₄₅₆₇₈₉";

/** Prototype price format ($1.83K · $72.22 · $0.4415); tiny prices as $0.0₈3972. */
export function TokenPrice({ value }: { value?: number | null }) {
  if (!isNum(value) || value <= 0) return <span>—</span>;
  if (value >= 1e6) return <span>${(value / 1e6).toFixed(2)}M</span>;
  if (value >= 1000) return <span>${(value / 1000).toFixed(2)}K</span>;
  if (value >= 1) return <span>${value.toFixed(2)}</span>;
  if (value >= 0.0001) return <span>${value.toPrecision(4)}</span>;
  const exp = Math.floor(Math.log10(value));
  const zeros = -exp - 1;
  const digits = (value / 10 ** exp).toPrecision(4).replace(".", "").replace(/0+$/, "") || "0";
  const sub = String(zeros)
    .split("")
    .map((d) => SUB[Number(d)])
    .join("");
  return (
    <span>
      <span className="sr-only">${value.toFixed(Math.min(20, zeros + 4))}</span>
      <span aria-hidden="true">
        $0.0{sub}
        {digits}
      </span>
    </span>
  );
}

function ChangeText({ token }: { token: TrendingToken }) {
  const c = change24h(token);
  if (c == null) return <small className="ex-tok__flat">—</small>;
  return (
    <small className={c >= 0 ? "up" : "down"}>
      <span aria-hidden="true">{c >= 0 ? "▲" : "▼"}</span>
      <span className="sr-only">{c >= 0 ? "up" : "down"}</span> {Math.abs(c).toFixed(2)}%
    </small>
  );
}

const IconSearch = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M20 20l-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Markets column. The search previews any Base token (name, ticker, or contract). Choosing a
 * preview pins it at the top of the list and selects it for the swap.
 */
export function ExchangeMarkets({
  items,
  loading,
  error,
  onRetry,
  selected,
  onSelect,
}: {
  items: TrendingToken[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  selected: TrendingToken | null;
  onSelect: (t: TrendingToken) => void;
}) {
  const titleId = useId();
  const listId = useId();
  const [q, setQ] = useState("");
  const [pinned, setPinned] = useState<TrendingToken[]>([]);
  const query = q.trim();
  const dq = useDebounced(query, 300);
  const canSearch = /^0x[a-fA-F0-9]{40}$/.test(dq) || dq.length >= 2;

  const remote = useQuery({
    queryKey: ["exchange-token-preview", dq.toLowerCase()],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/exchange/search?q=${encodeURIComponent(dq)}`, { signal, cache: "no-store" });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const json = (await res.json()) as { items?: TrendingToken[] };
      return Array.isArray(json.items) ? json.items : [];
    },
    enabled: canSearch,
    staleTime: 30_000,
    retry: false,
  });

  const preview = canSearch && dq.toLowerCase() === query.toLowerCase() ? (remote.data ?? []) : [];
  const showPreview = /^0x[a-fA-F0-9]{40}$/.test(query) || query.length >= 2;
  const searching = showPreview && (dq !== query || remote.isFetching);

  const listRef = useRef<HTMLUListElement>(null);
  const choose = (t: TrendingToken) => {
    if (!t.tokenAddress || !t.symbol) return;
    setPinned((prev) => dedupeTokens([t, ...prev]));
    onSelect(t);
    setQ("");
    listRef.current?.scrollTo({ top: 0 });
  };

  const rows = useMemo(() => {
    const rest = items.filter((t) => !pinned.some((p) => tokenKey(p) === tokenKey(t)));
    const head = pinned.filter((t) => t.tokenAddress && t.symbol);
    if (selected && !head.some((t) => tokenKey(t) === tokenKey(selected)) && !rest.some((t) => tokenKey(t) === tokenKey(selected))) {
      return dedupeTokens([selected, ...head, ...rest]);
    }
    return dedupeTokens([...head, ...rest]);
  }, [items, pinned, selected]);
  const selKey = selected ? tokenKey(selected) : "";

  return (
    <section className="rx-raised panel ex-mk" aria-labelledby={titleId}>
      <div className="panel__head">
        <div className="panel__title">
          <b id={titleId}>Markets</b>
          <span>Base · by 24h volume</span>
        </div>
      </div>
      <div className="panel__body">
        <div className="ex-mk__find">
          <label className="rx-input ex-mk__search">
            <IconSearch />
            <span className="sr-only">Search tokens</span>
            <input
              id="exMarketSearch"
              type="search"
              role="combobox"
              aria-expanded={showPreview}
              aria-controls={listId}
              aria-autocomplete="list"
              placeholder="Search token"
              autoComplete="off"
              spellCheck={false}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && q) {
                  e.preventDefault();
                  setQ("");
                } else if (e.key === "Enter" && preview[0]) {
                  e.preventDefault();
                  choose(preview[0]);
                }
              }}
            />
          </label>
          {showPreview ? (
            <ul className="ex-mk__preview" id={listId} role="listbox" aria-label={`Base tokens matching ${query}`}>
              {searching && !preview.length ? (
                <li className="ex-mk__preview-note" role="status">
                  <span className="rx-spin" aria-hidden="true" />
                  Searching Base…
                </li>
              ) : remote.isError ? (
                <li className="ex-mk__preview-note" role="alert">Couldn&apos;t search Base. Try again.</li>
              ) : preview.length ? (
                preview.map((t) => {
                  const sym = (t.symbol || "").replace(/^\$/, "");
                  return (
                    <li key={tokenKey(t)} role="presentation">
                      <button type="button" className="ex-tok" role="option" onClick={() => choose(t)}>
                        <ExchangeTokenLogo token={t} size={28} />
                        <span className="ex-tok__id">
                          <b>{sym}</b>
                          <span>{t.name || sym}</span>
                        </span>
                        <span className="ex-tok__px">
                          <TokenPrice value={t.usdPrice} />
                          <ChangeText token={t} />
                        </span>
                      </button>
                    </li>
                  );
                })
              ) : (
                <li className="ex-mk__preview-note" role="status">No Base token matches “{query}”.</li>
              )}
            </ul>
          ) : null}
        </div>

        {loading && !rows.length ? (
          <ul className="ex-mk__list" aria-busy="true" aria-label="Loading markets">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="ex-skel-row" aria-hidden="true">
                <span className="rx-skel ex-skel-row__logo" />
                <span className="ex-skel-row__id">
                  <span className="rx-skel" />
                  <span className="rx-skel" />
                </span>
                <span className="rx-skel ex-skel-row__px" />
              </li>
            ))}
          </ul>
        ) : rows.length ? (
          <ul ref={listRef} className="ex-mk__list" aria-label="Base tokens by 24h volume">
            {rows.map((t) => {
              const sym = (t.symbol || "").replace(/^\$/, "");
              const on = tokenKey(t) === selKey;
              return (
                <li key={tokenKey(t)}>
                  <button type="button" className="ex-tok" aria-pressed={on} onClick={() => onSelect(t)}>
                    <ExchangeTokenLogo token={t} />
                    <span className="ex-tok__id">
                      <b>{sym}</b>
                      <span>{t.name || sym}</span>
                    </span>
                    <span className="ex-tok__px">
                      <TokenPrice value={t.usdPrice} />
                      <ChangeText token={t} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : error ? (
          <div className="empty" role="alert">
            <b>Couldn&apos;t load markets</b>
            <p>The token list didn&apos;t answer. You can still swap any token from the swap.</p>
            <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={onRetry}>
              Try again
            </button>
          </div>
        ) : (
          <div className="empty" role="status">
            <b>No markets right now</b>
            <p>Search for a token by ticker or contract address.</p>
          </div>
        )}
      </div>
    </section>
  );
}
