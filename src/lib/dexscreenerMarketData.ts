/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DexScreener market overlay for the screener table.
 *
 * The table's Mcap sits next to an embedded DexScreener chart, so the two have to
 * agree. They can only agree if they come from the same place: Birdeye's `mc` and
 * DexScreener's `marketCap` are built from different supply data and disagree even
 * when both are perfectly fresh.
 *
 * So Birdeye stays the source of *discovery* — which tokens, in what order, with
 * what volume and liquidity — and DexScreener supplies the numbers we actually
 * render: market cap, price, and the pair the chart will open.
 *
 * Cost is one batched call per page (30 addresses per request), cached per token
 * for `TTL_MS` with an in-flight dedupe, so concurrent viewers of the same chain
 * collapse into a single upstream call. This is the same shape as the Robinhood
 * path in `robinhoodTokens.ts`, which already tracks the live chart.
 *
 * Deliberately NOT `unstable_cache`: its stale-while-revalidate serves an old
 * snapshot while refreshing behind it, which is exactly what made the Mcap column
 * drift away from the chart. An expired read here *waits* for a fresh value.
 */

import { DEX_CHAIN_SLUG } from "@/lib/api/dexscreener";
import { getLiveQuotePerBase } from "@/lib/livePoolPrice";
import { canReadPools, getLiveQuotesBatch } from "@/lib/livePoolBatch";

const DS = "https://api.dexscreener.com";

/** DexScreener caps the chain-scoped endpoint at 30 addresses per call. */
const BATCH_SIZE = 30;

/** Matches the table's 5s client poll — the freshest the UI can actually show. */
const TTL_MS = 5_000;

/**
 * If DexScreener is slow we fall back to Birdeye's numbers rather than hold the
 * whole table hostage. DexScreener normally answers in a few hundred ms.
 */
const FETCH_TIMEOUT_MS = 2_500;

/** The list's price refreshes wait this long for the chain, then keep the DexScreener snapshot. */
const LIVE_BATCH_TIMEOUT_MS = 4_000;

/**
 * Re-price the snapshot from the pools on chain: true = pool by pool (livePoolPrice), "batch" = the whole
 * page in one request (livePoolBatch: the list's price refreshes), false = the snapshot as it is.
 */
type LivePool = boolean | "batch";

type Window = "5m" | "1h" | "6h" | "24h";

export type MarketValuation = "circulating" | "fdv" | "missing";

export type DexMarketRow = {
  marketCap?: number;
  /** DexScreener circulating market cap only. Absent when the source omitted it. */
  circulatingMarketCap?: number;
  /** DexScreener FDV only. Never used as a circulating-cap order input. */
  fdv?: number;
  /** Which source produced the displayed marketCap. */
  valuation?: MarketValuation;
  usdPrice?: number;
  pairAddress?: string;
  quoteSymbol?: string;
  /** Base token identity. Filled when the registry row has no name or ticker (Golden / Pump stubs). */
  name?: string;
  symbol?: string;
  logo?: string;
  /** The pair's price change % and USD volume per window (RexScreener timeframes). */
  windows?: {
    priceChange?: Partial<Record<Window, number>>;
    volume?: Partial<Record<Window, number>>;
  };
  /** DexScreener dex id of the pair, e.g. "aerodrome" (the token page's chart head). */
  dexId?: string;
  /** The price was read on chain just now (not DexScreener's ~35 s snapshot). */
  livePriced?: boolean;
};

/** DexScreener's m5 / h1 / h6 / h24 blocks → 5m / 1h / 6h / 24h (signed numbers kept). */
function label(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s || undefined;
}

function windowsOf(block: unknown, signed: boolean): Partial<Record<Window, number>> | undefined {
  if (!block || typeof block !== "object") return undefined;
  const b = block as Record<string, unknown>;
  const out: Partial<Record<Window, number>> = {};
  const map: [string, Window][] = [["m5", "5m"], ["h1", "1h"], ["h6", "6h"], ["h24", "24h"]];
  for (const [k, w] of map) {
    const raw = b[k];
    const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
    if (Number.isFinite(n) && (signed || n >= 0)) out[w] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

type Entry = { at: number; row: DexMarketRow | null };

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const cacheKey = (slug: string, address: string) =>
  `${slug}|${address.toLowerCase()}`;

/** Drop entries well past their TTL so long-lived instances don't grow forever. */
function prune(now: number) {
  if (cache.size < 5_000) return;
  for (const [k, v] of cache) {
    if (now - v.at > TTL_MS * 20) cache.delete(k);
  }
}

/** DexScreener's pair of each token, keyed by lowercased address (throws when it can't be reached). */
async function fetchPairs(slug: string, addresses: string[]): Promise<Map<string, any>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);

  let pairs: any[] = [];
  try {
    const res = await fetch(`${DS}/tokens/v1/${slug}/${addresses.join(",")}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`dexscreener ${res.status}`);
    const j = await res.json();
    pairs = Array.isArray(j) ? j : (j?.pairs ?? []);
  } finally {
    clearTimeout(timer);
  }

  // One row per token, keeping the deepest-liquidity pair — that is the pair
  // DexScreener itself opens by default, so the chart shows what the row shows.
  //
  // Only pairs where our token is the BASE token count: in a pair where it is the
  // quote, `marketCap` describes the *other* token entirely.
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  const best = new Map<string, any>();
  for (const p of pairs) {
    const base = String(p?.baseToken?.address ?? "").toLowerCase();
    if (!base || !wanted.has(base)) continue;
    const prev = best.get(base);
    if (!prev || (num(p?.liquidity?.usd) ?? 0) > (num(prev?.liquidity?.usd) ?? 0)) {
      best.set(base, p);
    }
  }
  return best;
}

/** How far the pool has moved since the snapshot (null: no live price, or one that can't be right). */
function liveRatio(liveQuotePerBase: number | undefined, p: any): number | null {
  const snapQuotePerBase = num(p?.priceNative);
  if (!liveQuotePerBase || !snapQuotePerBase) return null;
  const ratio = liveQuotePerBase / snapQuotePerBase;
  return Number.isFinite(ratio) && ratio > 0.5 && ratio < 2 ? ratio : null;
}

async function fetchBatchInto(
  slug: string,
  addresses: string[],
  livePool: LivePool,
): Promise<void> {
  let best: Map<string, any>;
  try {
    best = await fetchPairs(slug, addresses);
  } catch {
    // Cache the miss: a transient DexScreener failure must not turn every
    // subsequent request into another slow, timing-out call. These rows fall back
    // to Birdeye's numbers and re-resolve on the next TTL window.
    const now = Date.now();
    for (const a of addresses) {
      const k = cacheKey(slug, a);
      if (!cache.has(k)) cache.set(k, { at: now, row: null });
    }
    return;
  }

  // Re-price the snapshot against the live on-chain pool so the Mcap tracks the
  // chart within seconds instead of trailing DexScreener's ~30s CDN cache. EVM
  // only; Solana and unreadable pools keep the snapshot untouched (empty map).
  const liveEntries: { pair: string; base: string; quote: string }[] = [];
  for (const p of best.values()) {
    const pair = typeof p?.pairAddress === "string" ? p.pairAddress : "";
    const base = String(p?.baseToken?.address ?? "");
    const quote = String(p?.quoteToken?.address ?? "");
    if (pair && base) liveEntries.push({ pair, base, quote });
  }
  let liveQpb = new Map<string, number>();
  if (livePool) {
    try {
      liveQpb =
        livePool === "batch"
          ? await Promise.race([
              getLiveQuotesBatch(slug, liveEntries),
              new Promise<Map<string, number>>((resolve) =>
                setTimeout(() => resolve(new Map()), LIVE_BATCH_TIMEOUT_MS),
              ),
            ])
          : await getLiveQuotePerBase(slug, liveEntries);
    } catch {
      liveQpb = new Map();
    }
  }

  const now = Date.now();
  for (const a of addresses) {
    const lower = a.toLowerCase();
    const p = best.get(lower);
    if (!p) {
      cache.set(cacheKey(slug, a), { at: now, row: null });
      continue;
    }

    // `marketCap ?? fdv` mirrors what DexScreener prints as "MKT CAP":
    // it falls back to FDV itself when circulating supply is unknown.
    // Limit orders read circulatingMarketCap and valuation, never this fallback.
    let circulatingMarketCap = num(p?.marketCap);
    let fdv = num(p?.fdv);
    let marketCap = circulatingMarketCap ?? fdv;
    const valuation: MarketValuation = circulatingMarketCap ? "circulating" : fdv ? "fdv" : "missing";
    let usdPrice = num(p?.priceUsd);

    // Scale by the live/snapshot price ratio, both in the quote asset. Supply and
    // quote→USD cancel, so a fresh pool price is all we need. Guard the ratio to a
    // sane band: a wild multiplier means bad data (stale snapshot priceNative, a
    // pool with near-zero reserves), and we'd rather show the snapshot than a
    // garbage number.
    const pairAddr =
      typeof p?.pairAddress === "string" ? p.pairAddress.toLowerCase() : "";
    const ratio = liveRatio(pairAddr ? liveQpb.get(pairAddr) : undefined, p);
    const livePriced = ratio != null;
    if (ratio != null) {
      if (marketCap) marketCap *= ratio;
      if (circulatingMarketCap) circulatingMarketCap *= ratio;
      if (fdv) fdv *= ratio;
      if (usdPrice) usdPrice *= ratio;
    }

    const imageUrl =
      typeof p?.info?.imageUrl === "string" && p.info.imageUrl.trim()
        ? p.info.imageUrl.trim()
        : undefined;

    const row: DexMarketRow = {
      marketCap,
      circulatingMarketCap,
      fdv,
      valuation,
      usdPrice,
      pairAddress:
        typeof p?.pairAddress === "string" ? p.pairAddress : undefined,
      quoteSymbol:
        typeof p?.quoteToken?.symbol === "string"
          ? p.quoteToken.symbol
          : undefined,
      name: label(p?.baseToken?.name),
      symbol: label(p?.baseToken?.symbol),
      logo: imageUrl,
      windows: {
        priceChange: windowsOf(p?.priceChange, true),
        volume: windowsOf(p?.volume, false),
      },
      dexId: typeof p?.dexId === "string" ? p.dexId : undefined,
      livePriced,
    };
    cache.set(cacheKey(slug, a), { at: now, row });
  }
}

/**
 * Live market data for a page of tokens, keyed by lowercased address.
 * Tokens DexScreener doesn't know about are simply absent — callers keep their
 * existing (Birdeye) values for those.
 */
export async function getDexMarketData(
  chain: string,
  addresses: string[],
  opts?: { livePool?: LivePool },
): Promise<Map<string, DexMarketRow>> {
  const out = new Map<string, DexMarketRow>();
  const slug = DEX_CHAIN_SLUG[String(chain || "").toLowerCase()];
  if (!slug) return out;

  const uniq = Array.from(
    new Set(
      addresses
        .map((a) => (typeof a === "string" ? a.trim() : ""))
        .filter(Boolean)
    )
  );
  if (!uniq.length) return out;

  const livePool: LivePool = opts?.livePool ?? true;

  const now = Date.now();
  const waits: Promise<void>[] = [];
  const need: string[] = [];

  for (const a of uniq) {
    const k = cacheKey(slug, a);
    const hit = cache.get(k);
    if (hit && now - hit.at < TTL_MS) continue; // fresh enough
    const running = inflight.get(k);
    if (running) {
      waits.push(running); // someone else is already fetching this token
      continue;
    }
    need.push(a);
  }

  for (let i = 0; i < need.length; i += BATCH_SIZE) {
    const batch = need.slice(i, i + BATCH_SIZE);
    const p = fetchBatchInto(slug, batch, livePool).finally(() => {
      for (const a of batch) inflight.delete(cacheKey(slug, a));
    });
    for (const a of batch) inflight.set(cacheKey(slug, a), p);
    waits.push(p);
  }

  // Wait for fresh values rather than serving what we happen to have.
  if (waits.length) await Promise.all(waits);
  prune(now);

  for (const a of uniq) {
    const hit = cache.get(cacheKey(slug, a));
    if (hit?.row) out.set(a.toLowerCase(), hit.row);
  }
  return out;
}

/* ---------------- the list's fast price feed (/api/trending/prices) ---------------- */

/** `p` = price (USD), `m` = market cap, `l` = read on chain just now (else DexScreener's ~35 s snapshot). */
export type LivePriceRow = { a: string; p?: number; m?: number; l?: 1 };

/** DexScreener only publishes every ~35 s: its pairs are asked for this often, the chain at every read. */
const SNAP_TTL_MS = 12_000;
/** Up to this age it is used as it is and renewed behind the answer (the chain's price scales it). */
const SNAP_STALE_MS = 45_000;
/** While DexScreener is down an even older one still does. */
const SNAP_KEEP_MS = 5 * 60_000;
const SNAP_RETRY_MS = 4_000;
const snaps = new Map<string, { at: number; tried: number; pair: any | null }>();
const snapInflight = new Map<string, Promise<void>>();

/** Snapshots being renewed behind an answer (the route lets them finish). */
export async function snapsSettled(): Promise<void> {
  await Promise.allSettled([...snapInflight.values()]);
}

/** Waits only for tokens without a usable snapshot (`wait`: for every one that is due). */
async function loadSnaps(slug: string, addresses: string[], wait: boolean): Promise<void> {
  const now = Date.now();
  if (snaps.size > 5_000) {
    for (const [k, v] of snaps) if (now - v.at > SNAP_KEEP_MS) snaps.delete(k);
  }
  const waits: Promise<void>[] = [];
  const need: string[] = [];
  let blocked = false;
  for (const a of addresses) {
    const k = cacheKey(slug, a);
    const hit = snaps.get(k);
    if (hit && (now - hit.at < SNAP_TTL_MS || now - hit.tried < SNAP_RETRY_MS)) continue;
    if (wait || !hit || now - hit.at > SNAP_STALE_MS) blocked = true;
    const running = snapInflight.get(k);
    if (running) waits.push(running);
    else need.push(a);
  }
  for (let i = 0; i < need.length; i += BATCH_SIZE) {
    const batch = need.slice(i, i + BATCH_SIZE);
    const job = fetchPairs(slug, batch)
      .then((best) => {
        const at = Date.now();
        for (const a of batch) {
          snaps.set(cacheKey(slug, a), { at, tried: at, pair: best.get(a.toLowerCase()) ?? null });
        }
      })
      .catch(() => {
        const tried = Date.now();
        for (const a of batch) {
          const k = cacheKey(slug, a);
          const hit = snaps.get(k);
          if (hit && tried - hit.at < SNAP_KEEP_MS) hit.tried = tried;
          else snaps.set(k, { at: 0, tried, pair: null });
        }
      })
      .finally(() => {
        for (const a of batch) snapInflight.delete(cacheKey(slug, a));
      });
    for (const a of batch) snapInflight.set(cacheKey(slug, a), job);
    waits.push(job);
  }
  if (blocked && waits.length) await Promise.all(waits);
}

/**
 * Price and market cap of a page of tokens, small and fast: the pools are read on chain at every call
 * (one request), DexScreener's snapshot (supply, USD value of the quote) only every SNAP_TTL_MS.
 */
export async function getLivePrices(chain: string, addresses: string[]): Promise<LivePriceRow[]> {
  const slug = DEX_CHAIN_SLUG[String(chain || "").toLowerCase()];
  if (!slug || !addresses.length) return [];
  await loadSnaps(slug, addresses, !canReadPools(slug));

  const pairOf = (a: string) => snaps.get(cacheKey(slug, a))?.pair ?? null;
  let quotes = new Map<string, number>();
  if (canReadPools(slug)) {
    const entries: { pair: string; base: string; quote: string }[] = [];
    for (const a of addresses) {
      const p = pairOf(a);
      const pair = typeof p?.pairAddress === "string" ? p.pairAddress : "";
      const base = String(p?.baseToken?.address ?? "");
      if (pair && base) entries.push({ pair, base, quote: String(p?.quoteToken?.address ?? "") });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      quotes = await Promise.race([
        getLiveQuotesBatch(slug, entries),
        new Promise<Map<string, number>>((resolve) => {
          timer = setTimeout(() => resolve(new Map()), LIVE_BATCH_TIMEOUT_MS);
        }),
      ]);
    } catch {
      quotes = new Map();
    } finally {
      clearTimeout(timer);
    }
  }

  const out: LivePriceRow[] = [];
  for (const a of addresses) {
    const p = pairOf(a);
    if (!p) continue;
    const ratio = liveRatio(quotes.get(String(p?.pairAddress ?? "").toLowerCase()), p);
    const usd = num(p?.priceUsd);
    const mcap = num(p?.marketCap) ?? num(p?.fdv);
    const row: LivePriceRow = { a };
    if (usd) row.p = ratio != null ? usd * ratio : usd;
    if (mcap) row.m = ratio != null ? mcap * ratio : mcap;
    if (ratio != null) row.l = 1;
    out.push(row);
  }
  return out;
}

/**
 * Overlay live DexScreener market data onto screener rows.
 *
 * Only market cap and price are replaced — the numbers rendered beside the chart.
 * Volume and liquidity stay on Birdeye's aggregate figures, which span every pool
 * rather than just the deepest one. `pairAddress` is passed through so the chart
 * embed opens the exact pair these numbers came from.
 */
export async function applyDexMarketOverlay(
  items: any[],
  chain: string,
  opts?: { livePool?: LivePool; dexOnly?: boolean },
): Promise<any[]> {
  if (!items.length) return items;
  return withNativeMarketCap(await overlayDexMarket(items, chain, opts));
}

/** Native ETH in Uniswap v4 pools: no token contract, so no supply and no market cap from DexScreener. */
const NATIVE_ETH = new Set([
  "0x0000000000000000000000000000000000000000",
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
]);
const ETH_SUPPLY_TTL_MS = 3_600_000;
let ethSupply: { value: number; at: number } | null = null;
let ethSupplyLoading: Promise<number | null> | null = null;

/** ETH's circulating supply (CoinGecko market cap / price), cached for an hour. */
async function getEthSupply(): Promise<number | null> {
  if (ethSupply && Date.now() - ethSupply.at < ETH_SUPPLY_TTL_MS) return ethSupply.value;
  ethSupplyLoading ??= (async () => {
    try {
      const res = await fetch(
        "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd&include_market_cap=true",
        { cache: "no-store", signal: AbortSignal.timeout(4_000), headers: { accept: "application/json" } },
      );
      const j: any = res.ok ? await res.json() : null;
      const cap = num(j?.ethereum?.usd_market_cap);
      const usd = num(j?.ethereum?.usd);
      if (cap && usd) ethSupply = { value: cap / usd, at: Date.now() };
    } catch {
      /* keep the last value */
    }
    return ethSupply?.value ?? null;
  })().finally(() => {
    ethSupplyLoading = null;
  });
  return ethSupplyLoading;
}

/** Native ETH rows get ETH's market cap (supply × the row's price), the number every chain shares. */
export async function withNativeMarketCap(items: any[]): Promise<any[]> {
  if (!items.some((it) => NATIVE_ETH.has(String(it?.tokenAddress ?? "").toLowerCase()))) return items;
  const supply = await getEthSupply();
  if (!supply) return items;
  return items.map((it) => {
    if (!NATIVE_ETH.has(String(it?.tokenAddress ?? "").toLowerCase())) return it;
    const price = num(it?.usdPrice);
    return price && !(num(it?.marketCap) ?? 0) ? { ...it, marketCap: supply * price } : it;
  });
}

async function overlayDexMarket(
  items: any[],
  chain: string,
  opts?: { livePool?: LivePool; dexOnly?: boolean },
): Promise<any[]> {

  const byAddress = await getDexMarketData(
    chain,
    items.map((it) => String(it?.tokenAddress ?? "")),
    opts,
  );
  const dexOnly = Boolean(opts?.dexOnly);
  if (!byAddress.size && !dexOnly) return items;

  return items.map((it) => {
    const row = byAddress.get(String(it?.tokenAddress ?? "").toLowerCase());
    if (!row) {
      // Already Dex-sourced (e.g. Robinhood). Keep those numbers.
      if (it?.pairAddress) return it;
      if (!dexOnly) return it;
      return { ...it, marketCap: undefined, usdPrice: undefined };
    }
    return {
      ...it,
      marketCap: dexOnly ? row.marketCap : (row.marketCap ?? it?.marketCap),
      circulatingMarketCap: row.circulatingMarketCap ?? it?.circulatingMarketCap,
      fdv: row.fdv ?? it?.fdv,
      valuation: row.valuation ?? it?.valuation,
      usdPrice: dexOnly ? row.usdPrice : (row.usdPrice ?? it?.usdPrice),
      pairAddress: row.pairAddress ?? it?.pairAddress,
      quoteSymbol: row.quoteSymbol ?? it?.quoteSymbol,
      // Registry stubs have an address and a logo, but no name. The pair's base token is that identity,
      // and the report cannot be generated without a ticker.
      name: label(it?.name) ?? row.name,
      symbol: label(it?.symbol) ?? row.symbol,
      logo: it?.logo || row.logo,
      dexWindows: row.windows ?? it?.dexWindows,
      dexId: row.dexId ?? it?.dexId,
      livePriced: row.livePriced || undefined,
    };
  });
}
