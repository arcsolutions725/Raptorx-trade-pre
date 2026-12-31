"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { StackItem } from "@/lib/stacks/catalog";
import { chartAddress, tradeHref, uniqueStackItems } from "@/lib/stacks/items";

type TokenItem = Extract<StackItem, { kind: "t" }>;
type MarketItem = Extract<StackItem, { kind: "m" }>;
type Quote = { price: number | null; change: number | null };
type Tf = "1H" | "1D" | "1W" | "1M";

const TF_QUERY: Record<Tf, { type: string; take: number }> = {
  "1H": { type: "5m", take: 12 },
  "1D": { type: "1H", take: 24 },
  "1W": { type: "4H", take: 42 },
  "1M": { type: "1D", take: 30 },
};

function fmtPrice(n: number | null) {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

function fmtPct(n: number | null) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function tokensOf(items: StackItem[]) {
  return uniqueStackItems(items).filter((i): i is TokenItem => i.kind === "t");
}

function marketsOf(items: StackItem[]) {
  return uniqueStackItems(items).filter((i): i is MarketItem => i.kind === "m");
}

export function useStackQuotes(items: StackItem[]) {
  const tokens = useMemo(() => tokensOf(items), [items]);
  const key = tokens.map((t) => `${t.symbol}:${chartAddress(t) || ""}`).join("|");
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});

  useEffect(() => {
    const addrs = [...new Set(tokens.map(chartAddress).filter(Boolean))] as string[];
    if (!addrs.length) {
      setQuotes({});
      return;
    }
    let cancelled = false;
    void fetch(`https://api.dexscreener.com/latest/dex/tokens/${addrs.join(",")}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const next: Record<string, Quote> = {};
        for (const t of tokens) {
          const addr = chartAddress(t)?.toLowerCase();
          const pairs = ((d?.pairs || []) as Array<{ baseToken?: { address?: string }; priceUsd?: string; priceChange?: { h24?: number }; liquidity?: { usd?: number } }>).filter(
            (p) => String(p?.baseToken?.address || "").toLowerCase() === addr,
          );
          const best = pairs.sort((a, b) => (b?.liquidity?.usd || 0) - (a?.liquidity?.usd || 0))[0];
          next[t.symbol.toUpperCase()] = {
            price: best?.priceUsd != null ? Number(best.priceUsd) : null,
            change: best?.priceChange?.h24 != null ? Number(best.priceChange.h24) : null,
          };
        }
        setQuotes(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // tokens is derived from key; depending on the array would refetch every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return quotes;
}

function areaPath(values: number[], w: number, h: number) {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = h - ((v - min) / span) * (h - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `M0,${h} L${pts.join(" L")} L${w},${h} Z`;
}

function linePath(values: number[], w: number, h: number) {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 8) - 4;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export function ChartWidget({ items }: { items: StackItem[] }) {
  const tokens = tokensOf(items);
  const token = tokens[0];
  const quotes = useStackQuotes(items);
  const [tf, setTf] = useState<Tf>("1D");
  const [closes, setCloses] = useState<number[] | null>(null);
  const addr = token ? chartAddress(token) : null;

  useEffect(() => {
    if (!addr) {
      setCloses([]);
      return;
    }
    let cancelled = false;
    setCloses(null);
    const q = TF_QUERY[tf];
    void fetch(`/api/token-candles?address=${addr}&type=${q.type}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const rows = Array.isArray(d?.candles) ? d.candles : [];
        setCloses(rows.slice(-q.take).map((c: { c?: number }) => Number(c.c)).filter((n: number) => Number.isFinite(n)));
      })
      .catch(() => {
        if (!cancelled) setCloses([]);
      });
    return () => {
      cancelled = true;
    };
  }, [addr, tf]);

  if (!token) return <p className="tm-empty">Search any token or stock: ticker, name or contract address.</p>;
  const quote = quotes[token.symbol.toUpperCase()];
  const up = (quote?.change ?? 0) >= 0;
  const color = up ? "var(--tm-up)" : "var(--tm-down)";

  return (
    <div className="tm-chart">
      <div className="tm-chart__h">
        <span className="tm-chart__s">
          <b>{token.symbol}</b>
          <small>Live price</small>
        </span>
        <span className="tm-chart__p">
          <b>{fmtPrice(quote?.price ?? null)}</b>
          <small className={up ? "is-up" : "is-down"}>{fmtPct(quote?.change ?? null)}</small>
        </span>
        <span className="tm-tf" role="group" aria-label="Timeframe">
          {(["1H", "1D", "1W", "1M"] as const).map((x) => (
            <button key={x} type="button" className={x === tf ? "is-on" : ""} onClick={() => setTf(x)}>
              {x}
            </button>
          ))}
        </span>
        <span className="tm-bs">
          <Link className="tm-buy" href={tradeHref(token)}>
            Buy
          </Link>
          <Link className="tm-sell" href={tradeHref(token)}>
            Sell
          </Link>
        </span>
      </div>
      <div className="tm-chart__g">
        {closes && closes.length > 1 ? (
          <svg className="tm-area" viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
            <path d={areaPath(closes, 600, 200)} fill={color} opacity="0.18" />
            <path d={linePath(closes, 600, 200)} fill="none" stroke={color} strokeWidth="2" />
          </svg>
        ) : (
          <p className="tm-empty">{closes ? `No ${token.symbol} chart data yet.` : `Loading the ${token.symbol} chart…`}</p>
        )}
        <span className="tm-chart__grid" aria-hidden="true" />
      </div>
    </div>
  );
}

export function PositionsWidget({ items }: { items: StackItem[] }) {
  const tokens = tokensOf(items);
  const markets = marketsOf(items);
  const quotes = useStackQuotes(items);
  if (!tokens.length && !markets.length) return <p className="tm-empty">Add markets or tokens to see positions.</p>;
  return (
    <div className="tm-tb" role="table" aria-label="Positions">
      <div className="tm-tb__r tm-tb__h" role="row">
        <span role="columnheader">Position</span>
        <span role="columnheader">Side</span>
        <span role="columnheader">Price</span>
        <span role="columnheader">24h</span>
        <span role="columnheader">
          <span className="sr-only">Trade</span>
        </span>
      </div>
      {tokens.map((t) => {
        const q = quotes[t.symbol.toUpperCase()];
        const up = (q?.change ?? 0) >= 0;
        return (
          <div className="tm-tb__r" role="row" key={`t-${t.symbol}`}>
            <span role="cell" className="tm-tb__n">
              <b>{t.symbol}</b>
            </span>
            <span role="cell" className="tm-side">
              Token
            </span>
            <span role="cell">{fmtPrice(q?.price ?? null)}</span>
            <span role="cell" className={up ? "is-up" : "is-down"}>
              {fmtPct(q?.change ?? null)}
            </span>
            <span role="cell" className="tm-bs">
              <Link className="tm-buy" href={tradeHref(t)}>
                Buy
              </Link>
              <Link className="tm-sell" href={tradeHref(t)}>
                Sell
              </Link>
            </span>
          </div>
        );
      })}
      {markets.map((m) => (
        <div className="tm-tb__r" role="row" key={`m-${m.question}`}>
          <span role="cell" className="tm-tb__n">
            <b>{m.question}</b>
          </span>
          <span role="cell" className="tm-side">
            Yes
          </span>
          <span role="cell">{m.yesCents != null ? `${m.yesCents}¢` : "—"}</span>
          <span role="cell">—</span>
          <span role="cell">
            {m.href ? (
              <Link className="tm-yes" href={m.href}>
                Trade
              </Link>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}

export function MoversWidget({ items }: { items: StackItem[] }) {
  const tokens = tokensOf(items);
  const quotes = useStackQuotes(items);
  if (!tokens.length) return <p className="tm-empty">Add tokens to see movers.</p>;
  return (
    <div className="tm-heat">
      {tokens.map((t) => {
        const q = quotes[t.symbol.toUpperCase()];
        const chg = q?.change ?? 0;
        const up = chg >= 0;
        return (
          <Link key={t.symbol} className="tm-heat__c" href={tradeHref(t)} style={{ ["--hc" as string]: up ? "var(--tm-up)" : "var(--tm-down)", ["--ha" as string]: Math.min(0.45, Math.abs(chg) / 20) }}>
            <b>{t.symbol}</b>
            <span>{fmtPct(q?.change ?? null)}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function PerformanceWidget({ items }: { items: StackItem[] }) {
  const tokens = tokensOf(items);
  const quotes = useStackQuotes(items);
  const changes = tokens.map((t) => quotes[t.symbol.toUpperCase()]?.change).filter((n): n is number => n != null && Number.isFinite(n));
  const avg = changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : null;
  const up = (avg ?? 0) >= 0;
  return (
    <div className="tm-perf">
      <div className="tm-perf__h">
        <span>
          <b className={up ? "is-up" : "is-down"}>{fmtPct(avg)}</b>
          <small>Average 24h</small>
        </span>
      </div>
      <div className="tm-perf__f">
        {tokens.map((t) => (
          <span key={t.symbol}>
            {t.symbol} <b className={(quotes[t.symbol.toUpperCase()]?.change ?? 0) >= 0 ? "is-up" : "is-down"}>{fmtPct(quotes[t.symbol.toUpperCase()]?.change ?? null)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AllocationWidget({ items }: { items: StackItem[] }) {
  const tokens = tokensOf(items);
  const markets = marketsOf(items);
  const n = tokens.length + markets.length;
  if (!n) return <p className="tm-empty">Add items to fill allocation.</p>;
  const share = Math.round(100 / n);
  return (
    <div className="tm-alloc">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="36" fill="none" stroke="var(--tm-ac)" strokeWidth="12" />
        <text x="50" y="48" textAnchor="middle" className="tm-alloc__n">
          {n}
        </text>
        <text x="50" y="61" textAnchor="middle" className="tm-alloc__l">
          items
        </text>
      </svg>
      <ul>
        {tokens.map((t) => (
          <li key={t.symbol}>
            <i style={{ background: "var(--tm-ac)" }} />
            <span>{t.symbol}</span>
            <b>{share}%</b>
          </li>
        ))}
        {markets.map((m) => (
          <li key={m.question}>
            <i style={{ background: "var(--tm-up)" }} />
            <span>{m.question}</span>
            <b>{share}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
