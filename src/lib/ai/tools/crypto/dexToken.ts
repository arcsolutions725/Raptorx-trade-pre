/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Base token lookup and live market snapshot from DexScreener (keyless). Claw uses it to find a
 * token named in a question and to ground every token answer in live numbers, so it does not
 * depend on the screener's list provider being available.
 */

const DS = "https://api.dexscreener.com";
const TIMEOUT_MS = 6_000;

export type DexTokenSnapshot = {
  chainId: "base";
  tokenAddress: string;
  symbol: string;
  name: string;
  logo?: string;
  priceUsd?: number;
  marketCap?: number;
  fdv?: number;
  liquidityUsd?: number;
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  txns24h?: { buys?: number; sells?: number };
  pairCreatedAt?: number;
  dexId?: string;
  quoteSymbol?: string;
  pairAddress?: string;
  pairUrl?: string;
  pairsOnBase?: number;
  websites?: string[];
  socials?: { type: string; url: string }[];
};

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};

async function dsGet(path: string): Promise<any> {
  try {
    const res = await fetch(`${DS}${path}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const liq = (p: any) => num(p?.liquidity?.usd) ?? 0;

function snapshotFromPairs(pairs: any[], address: string): DexTokenSnapshot | null {
  const all = pairs.filter(
    (p) => p?.chainId === "base" && String(p?.baseToken?.address || "").toLowerCase() === address.toLowerCase(),
  );
  if (!all.length) return null;
  const top = [...all].sort((a, b) => liq(b) - liq(a))[0];
  // Thin pools carry wash volume that would swamp the real figure.
  const floor = Math.max(10_000, liq(top) * 0.01);
  const own = all.filter((p) => p === top || liq(p) >= floor);
  const pick = (block: any) =>
    block && typeof block === "object"
      ? { m5: num(block.m5), h1: num(block.h1), h6: num(block.h6), h24: num(block.h24) }
      : undefined;
  return {
    chainId: "base",
    tokenAddress: top.baseToken.address,
    symbol: String(top.baseToken.symbol || ""),
    name: String(top.baseToken.name || top.baseToken.symbol || ""),
    logo: top.info?.imageUrl || undefined,
    priceUsd: num(top.priceUsd),
    marketCap: num(top.marketCap),
    fdv: num(top.fdv),
    liquidityUsd: own.reduce((s, p) => s + liq(p), 0) || undefined,
    volume: {
      m5: own.reduce((s, p) => s + (num(p?.volume?.m5) ?? 0), 0),
      h1: own.reduce((s, p) => s + (num(p?.volume?.h1) ?? 0), 0),
      h6: own.reduce((s, p) => s + (num(p?.volume?.h6) ?? 0), 0),
      h24: own.reduce((s, p) => s + (num(p?.volume?.h24) ?? 0), 0),
    },
    priceChange: pick(top.priceChange),
    txns24h: { buys: num(top.txns?.h24?.buys), sells: num(top.txns?.h24?.sells) },
    pairCreatedAt: num(top.pairCreatedAt),
    dexId: top.dexId || undefined,
    quoteSymbol: top.quoteToken?.symbol || undefined,
    pairAddress: top.pairAddress || undefined,
    pairUrl: top.url || undefined,
    pairsOnBase: own.length,
    websites: Array.isArray(top.info?.websites)
      ? top.info.websites.map((w: any) => String(w?.url || "")).filter(Boolean)
      : undefined,
    socials: Array.isArray(top.info?.socials)
      ? top.info.socials
          .map((s: any) => ({ type: String(s?.type || ""), url: String(s?.url || "") }))
          .filter((s: { url: string }) => s.url)
      : undefined,
  };
}

/** Live snapshot of a Base token by contract address (its pools summed, the deepest pool for price). */
export async function fetchBaseTokenSnapshot(address: string): Promise<DexTokenSnapshot | null> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return null;
  const json = await dsGet(`/token-pairs/v1/base/${address}`);
  const pairs: any[] = Array.isArray(json) ? json : Array.isArray(json?.pairs) ? json.pairs : [];
  return snapshotFromPairs(pairs, address);
}

/**
 * How well a token matches the query: exact ticker > exact name > ticker prefix ("virtuals" for
 * VIRTUAL) > name's first word ("venice" for Venice Token). Copycats often copy the exact name,
 * which is why liquidity also counts.
 */
function matchWeight(query: string, symbol: string, name: string): number {
  const q = query.toLowerCase();
  const s = symbol.toLowerCase();
  const n = name.toLowerCase();
  if (s === q) return 20;
  if (n === q) return 10;
  if (q.length < 3) return 0;
  if (s.startsWith(q) || (s.length >= 3 && q.startsWith(s))) return 5;
  if (n.split(/[\s-]+/)[0] === q) return 1;
  return 0;
}

/**
 * The Base token a ticker, name or address means. Every matching token is scored by its total
 * Base liquidity times how well it matches, so the real project beats same-named copycats.
 */
export async function searchBaseToken(query: string, retried = false): Promise<DexTokenSnapshot | null> {
  const q = query.replace(/^\$/, "").trim();
  if (!q) return null;
  if (/^0x[a-fA-F0-9]{40}$/.test(q)) return fetchBaseTokenSnapshot(q);
  const json = await dsGet(`/latest/dex/search?q=${encodeURIComponent(q)}`);
  const pairs: any[] = (Array.isArray(json?.pairs) ? json.pairs : []).filter((p: any) => p?.chainId === "base");
  const tokens = new Map<string, { weight: number; liquidity: number }>();
  for (const p of pairs) {
    const address = String(p?.baseToken?.address || "").toLowerCase();
    if (!address) continue;
    const weight = matchWeight(q, String(p.baseToken.symbol || ""), String(p.baseToken.name || ""));
    if (!weight) continue;
    const cur = tokens.get(address) ?? { weight, liquidity: 0 };
    cur.liquidity += liq(p);
    tokens.set(address, cur);
  }
  const ranked = [...tokens.entries()]
    .filter(([, t]) => t.liquidity >= (t.weight === 20 ? 5_000 : 50_000))
    .sort((a, b) => b[1].weight * b[1].liquidity - a[1].weight * a[1].liquidity);
  if (!ranked.length) {
    return q.length > 3 && /s$/i.test(q) && !retried ? searchBaseToken(q.slice(0, -1), true) : null;
  }
  const pairAddress = pairs.find((p) => String(p.baseToken.address).toLowerCase() === ranked[0][0])!.baseToken.address;
  return (await fetchBaseTokenSnapshot(pairAddress)) ?? snapshotFromPairs(pairs, pairAddress);
}
