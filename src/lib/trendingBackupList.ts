/**
 * Base token list used while Birdeye cannot be read (Uniblock monthly quota).
 *
 * GeckoTerminal's public pools endpoint stops at 10 pages of 20 pools. After the
 * same quality filters the screener uses, that is only a few dozen tokens — three
 * pages of 25. CoinGecko's Base ecosystem list is thousands of contracts; DexScreener
 * fills liquidity so the usual min-liquidity and dust filters still apply.
 */

import { unstable_cache } from "next/cache";
import { shouldKeepTrendingToken } from "@/lib/trendingQuality";

const CG_TIMEOUT_MS = 20_000;
const DS = "https://api.dexscreener.com";
const DS_BATCH = 30;
const DS_CONCURRENCY = 4;
const DS_TIMEOUT_MS = 8_000;
const MARKET_PAGE_SIZE = 250;
const MARKET_MAX_PAGES = 12;
/** A finished backup shorter than this is treated as a failed read, not the market. */
const MIN_BACKUP_TOKENS = 100;

export type BackupToken = {
  chainId: "base";
  tokenAddress: string;
  name?: string;
  uniqueName: null;
  symbol?: string;
  logo?: string;
  usdPrice?: number;
  marketCap?: number;
  liquidityUsd?: number;
  pricePercentChange: { "24h"?: number };
  volumePercentChange: { "24h": undefined };
  totalVolume: { "24h"?: number };
  createdAt?: number;
};

type CgMarket = {
  id?: string;
  symbol?: string;
  name?: string;
  image?: string;
  current_price?: number | null;
  market_cap?: number | null;
  total_volume?: number | null;
  price_change_percentage_24h?: number | null;
};

type DexHit = {
  liquidityUsd: number;
  usdPrice?: number;
  marketCap?: number;
  volume24h?: number;
  priceChange24h?: number;
  logo?: string;
  name?: string;
  symbol?: string;
  createdAt?: number;
};

function cgConfig(): { base: string; headers: Record<string, string> } {
  const pro = process.env.COINGECKO_PRO_API_KEY?.trim();
  const demo = process.env.COINGECKO_API_KEY?.trim();
  if (pro) {
    return {
      base: "https://pro-api.coingecko.com/api/v3",
      headers: { accept: "application/json", "x-cg-pro-api-key": pro },
    };
  }
  return {
    base: "https://api.coingecko.com/api/v3",
    headers: demo
      ? { accept: "application/json", "x-cg-demo-api-key": demo }
      : { accept: "application/json" },
  };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cgJson(path: string): Promise<unknown> {
  const { base, headers } = cgConfig();
  let lastStatus = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${base}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(CG_TIMEOUT_MS),
      headers,
    });
    lastStatus = res.status;
    if (res.ok) return res.json();
    if (res.status !== 429 || attempt === 3) break;
    await pause(2_000 * (attempt + 1));
  }
  throw new Error(`CoinGecko ${path}: HTTP ${lastStatus}`);
}

const baseAddressMap = unstable_cache(
  async (): Promise<Record<string, string>> => {
    const list = (await cgJson("/coins/list?include_platform=true")) as {
      id?: string;
      platforms?: Record<string, string | null>;
    }[];
    if (!Array.isArray(list)) throw new Error("cg-base-map-empty");
    const out: Record<string, string> = {};
    for (const coin of list) {
      const addr = String(coin?.platforms?.base ?? "").toLowerCase();
      if (coin?.id && /^0x[a-f0-9]{40}$/.test(addr)) out[coin.id] = addr;
    }
    if (!Object.keys(out).length) throw new Error("cg-base-map-empty");
    return out;
  },
  ["cg-base-address-map-v1"],
  { revalidate: 6 * 60 * 60 },
);

async function baseEcosystemMarkets(): Promise<CgMarket[]> {
  const rows: CgMarket[] = [];
  for (let page = 1; page <= MARKET_MAX_PAGES; page++) {
    let chunk: CgMarket[] | null = null;
    try {
      chunk = (await cgJson(
        `/coins/markets?vs_currency=usd&category=base-ecosystem&order=volume_desc&per_page=${MARKET_PAGE_SIZE}&page=${page}`,
      )) as CgMarket[];
    } catch (e) {
      // A later page can 429 after the top of the list is already in. Keep that
      // rather than falling back to the short GeckoTerminal list.
      if (rows.length >= MARKET_PAGE_SIZE) break;
      throw e;
    }
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    rows.push(...chunk);
    if (chunk.length < MARKET_PAGE_SIZE) break;
    if (page < MARKET_MAX_PAGES) await pause(800);
  }
  if (!rows.length) throw new Error("cg-base-markets-empty");
  return rows;
}

function num(v: unknown): number | undefined {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
}

async function dexBatch(addresses: string[]): Promise<Map<string, DexHit>> {
  const best = new Map<string, DexHit>();
  const res = await fetch(`${DS}/tokens/v1/base/${addresses.join(",")}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(DS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`dexscreener ${res.status}`);
  const json = await res.json();
  const pairs: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.pairs) ? json.pairs : [];
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  for (const raw of pairs) {
    const p = raw as {
      baseToken?: { address?: string; name?: string; symbol?: string };
      liquidity?: { usd?: number };
      priceUsd?: string;
      marketCap?: number;
      fdv?: number;
      volume?: { h24?: number };
      priceChange?: { h24?: number };
      pairCreatedAt?: number;
      info?: { imageUrl?: string };
    };
    const addr = String(p?.baseToken?.address ?? "").toLowerCase();
    if (!wanted.has(addr)) continue;
    const liquidityUsd = num(p?.liquidity?.usd) ?? 0;
    const prev = best.get(addr);
    if (prev && prev.liquidityUsd >= liquidityUsd) continue;
    const created = num(p?.pairCreatedAt);
    best.set(addr, {
      liquidityUsd,
      usdPrice: num(p?.priceUsd),
      marketCap: num(p?.marketCap) ?? num(p?.fdv),
      volume24h: num(p?.volume?.h24),
      priceChange24h: num(p?.priceChange?.h24),
      logo: p?.info?.imageUrl,
      name: p?.baseToken?.name,
      symbol: p?.baseToken?.symbol,
      createdAt: created && created > 0 ? created : undefined,
    });
  }
  return best;
}

async function dexByAddress(addresses: string[]): Promise<Map<string, DexHit>> {
  const out = new Map<string, DexHit>();
  let failed = 0;
  let batches = 0;
  for (let i = 0; i < addresses.length; i += DS_BATCH * DS_CONCURRENCY) {
    const slice = addresses.slice(i, i + DS_BATCH * DS_CONCURRENCY);
    const jobs: Promise<void>[] = [];
    for (let j = 0; j < slice.length; j += DS_BATCH) {
      const batch = slice.slice(j, j + DS_BATCH);
      batches++;
      jobs.push(
        dexBatch(batch)
          .then((hits) => {
            for (const [addr, hit] of hits) out.set(addr, hit);
          })
          .catch(() => {
            failed++;
          }),
      );
    }
    await Promise.all(jobs);
  }
  if (batches > 0 && failed === batches) throw new Error("dexscreener-backup-failed");
  if (batches > 2 && failed / batches > 0.5) throw new Error("dexscreener-backup-partial");
  return out;
}

async function buildCoinGeckoBackupTokens(minLiquidity: number): Promise<BackupToken[]> {
  const [addresses, markets] = await Promise.all([baseAddressMap(), baseEcosystemMarkets()]);
  const candidates: { addr: string; market: CgMarket }[] = [];
  const seen = new Set<string>();
  for (const market of markets) {
    const addr = market.id ? addresses[market.id] : undefined;
    if (!addr || seen.has(addr)) continue;
    const mc = num(market.market_cap);
    if (mc !== undefined && mc > 0 && mc < 1_000) continue;
    seen.add(addr);
    candidates.push({ addr, market });
  }

  const dex = await dexByAddress(candidates.map((c) => c.addr));
  const tokens: BackupToken[] = [];
  for (const { addr, market } of candidates) {
    const hit = dex.get(addr);
    const liquidityUsd = hit?.liquidityUsd;
    if (minLiquidity > 0 && !(typeof liquidityUsd === "number" && liquidityUsd >= minLiquidity)) {
      continue;
    }
    const row: BackupToken = {
      chainId: "base",
      tokenAddress: addr,
      name: hit?.name || market.name,
      uniqueName: null,
      symbol: hit?.symbol || market.symbol,
      logo: hit?.logo || market.image,
      usdPrice: hit?.usdPrice ?? num(market.current_price),
      marketCap: hit?.marketCap ?? num(market.market_cap),
      liquidityUsd,
      pricePercentChange: {
        "24h": hit?.priceChange24h ?? num(market.price_change_percentage_24h),
      },
      volumePercentChange: { "24h": undefined },
      totalVolume: { "24h": hit?.volume24h ?? num(market.total_volume) },
      createdAt: hit?.createdAt,
    };
    if (!shouldKeepTrendingToken(row)) continue;
    tokens.push(row);
  }
  if (tokens.length < MIN_BACKUP_TOKENS) throw new Error("cg-backup-too-short");
  return tokens;
}

const coinGeckoBackupCached = unstable_cache(
  async (minLiquidity: number): Promise<BackupToken[]> => buildCoinGeckoBackupTokens(minLiquidity),
  ["cg-base-backup-list-v1"],
  { revalidate: 30 * 60 },
);

/** CoinGecko + DexScreener Base list, or [] when that read fails. */
export async function coinGeckoBackupTokens(minLiquidity: number): Promise<BackupToken[]> {
  try {
    return await coinGeckoBackupCached(minLiquidity);
  } catch {
    return [];
  }
}

export function mergeBackupTokens(primary: BackupToken[], extra: BackupToken[]): BackupToken[] {
  const seen = new Set(primary.map((t) => t.tokenAddress.toLowerCase()));
  const out = primary.slice();
  for (const row of extra) {
    const addr = String(row?.tokenAddress ?? "").toLowerCase();
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    out.push(row);
  }
  return out;
}

function metric(row: BackupToken, sortBy: string): number {
  if (sortBy === "mc" || sortBy === "market_cap") return row.marketCap ?? 0;
  if (sortBy === "liquidity") return row.liquidityUsd ?? 0;
  if (sortBy === "v24hChangePercent" || sortBy.startsWith("price_change")) {
    return row.pricePercentChange?.["24h"] ?? 0;
  }
  if (sortBy === "recent_listing_time") return row.createdAt ?? 0;
  return row.totalVolume?.["24h"] ?? 0;
}

export function sortBackupTokens(
  tokens: BackupToken[],
  sortBy: string,
  sortType: "asc" | "desc",
): BackupToken[] {
  const dir = sortType === "asc" ? 1 : -1;
  return tokens.slice().sort((a, b) => {
    const d = metric(a, sortBy) - metric(b, sortBy);
    if (d !== 0) return d * dir;
    return a.tokenAddress.localeCompare(b.tokenAddress);
  });
}
