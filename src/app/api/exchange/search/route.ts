import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const DEX = "https://api.dexscreener.com";
const FULL_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

type DexToken = { address?: string; name?: string; symbol?: string };
type DexPair = {
  chainId?: string;
  baseToken?: DexToken;
  quoteToken?: DexToken;
  priceUsd?: string;
  volume?: { h24?: number };
  liquidity?: { usd?: number };
  priceChange?: { h24?: number };
  marketCap?: number;
  fdv?: number;
  info?: { imageUrl?: string };
};

type Preview = {
  chainId: "base";
  tokenAddress: string;
  name: string;
  symbol: string;
  logo?: string;
  usdPrice?: number;
  marketCap?: number;
  liquidityUsd?: number;
  pricePercentChange: { "24h"?: number };
  totalVolume: { "24h"?: number };
};

const finite = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

function previewFrom(token: DexToken, pair: DexPair): Preview | null {
  const address = token.address?.trim();
  const symbol = token.symbol?.trim().replace(/^\$/, "");
  if (!address || !symbol) return null;
  return {
    chainId: "base",
    tokenAddress: address,
    name: token.name?.trim() || symbol,
    symbol,
    logo: pair.info?.imageUrl,
    usdPrice: finite(pair.priceUsd),
    marketCap: finite(pair.marketCap) ?? finite(pair.fdv),
    liquidityUsd: finite(pair.liquidity?.usd),
    pricePercentChange: { "24h": finite(pair.priceChange?.h24) },
    totalVolume: { "24h": finite(pair.volume?.h24) },
  };
}

function textHit(token: DexToken | undefined, q: string): boolean {
  if (!token) return false;
  const sym = (token.symbol || "").replace(/^\$/, "").toLowerCase();
  const name = (token.name || "").toLowerCase();
  const addr = (token.address || "").toLowerCase();
  return sym.includes(q) || name.includes(q) || addr === q || (q.startsWith("0x") && q.length >= 6 && addr.startsWith(q));
}

/**
 * Any Base token by name, ticker, or contract. DexScreener search, not the screener's
 * short volume list, so a pasted token still has a preview.
 */
export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  const ql = q.toLowerCase();
  const isAddress = FULL_ADDRESS.test(q);
  if (!isAddress && ql.length < 2) {
    return NextResponse.json({ items: [] as Preview[] });
  }

  const url = isAddress
    ? `${DEX}/tokens/v1/base/${q}`
    : `${DEX}/latest/dex/search?q=${encodeURIComponent(q)}`;

  let pairs: DexPair[] = [];
  try {
    const res = await fetch(url, { cache: "no-store", headers: { accept: "application/json" } });
    if (!res.ok) {
      return NextResponse.json({ items: [] as Preview[], error: "search failed" }, { status: 502 });
    }
    const json = (await res.json()) as DexPair[] | { pairs?: DexPair[] };
    pairs = Array.isArray(json) ? json : Array.isArray(json?.pairs) ? json.pairs : [];
  } catch {
    return NextResponse.json({ items: [] as Preview[], error: "search failed" }, { status: 502 });
  }

  const best = new Map<string, Preview & { rank: number }>();
  for (const pair of pairs) {
    if (!isAddress && (pair.chainId || "").toLowerCase() !== "base") continue;
    const sides = isAddress
      ? [pair.baseToken, pair.quoteToken].filter((t) => (t?.address || "").toLowerCase() === ql)
      : [pair.baseToken, pair.quoteToken].filter((t) => textHit(t, ql));
    for (const token of sides) {
      if (!token) continue;
      const row = previewFrom(token, pair);
      if (!row) continue;
      const key = row.tokenAddress.toLowerCase();
      const sym = row.symbol.toLowerCase();
      const needle = ql.replace(/^\$/, "");
      const rank = isAddress || sym === needle ? 2 : sym.startsWith(needle) ? 1 : 0;
      const prev = best.get(key);
      if (prev && (prev.liquidityUsd ?? 0) >= (row.liquidityUsd ?? 0) && prev.rank >= rank) continue;
      best.set(key, { ...row, rank });
    }
  }

  const items = [...best.values()]
    .sort((a, b) => b.rank - a.rank || (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
    .map(({ rank: _rank, ...row }) => row);

  return NextResponse.json({ items });
}
