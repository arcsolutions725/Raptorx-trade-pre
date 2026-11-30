/**
 * Live on-chain prices of a page of pools in ONE request (Multicall3), for the screener's price refreshes.
 *
 * DexScreener publishes new prices only every ~35 s, so a list that moves with the market can't be fed from
 * it alone. livePoolPrice.ts reads pools one call at a time (too slow for a whole page); this reads them all
 * together, and also covers Uniswap v4 pools and the v3 forks whose slot0 has another shape (Aerodrome
 * Slipstream, Pancake): only the first word of slot0, the price, is decoded.
 *
 * Same contract as livePoolPrice: quote-per-base in the units of DexScreener's `priceNative`; a pool that
 * can't be read is simply absent and the caller keeps the DexScreener snapshot for it.
 */
import { createPublicClient, encodeFunctionData, http, parseAbi, type PublicClient } from "viem";

/** Same kill switch as livePoolPrice. */
const DISABLED = /^(1|true|on)$/i.test(process.env.DISABLE_LIVE_POOL_MCAP ?? "");

/**
 * Chains read here, each with its nodes in order of preference (RPC env names as in livePoolPrice). The
 * public ones are rate-limited, so one that refuses hands over to the next.
 */
const nodes = (...urls: (string | undefined)[]) => urls.filter((u): u is string => !!u);
const RPC_URLS: Record<string, string[] | undefined> = {
  base: nodes(
    process.env.BASE_RPC_URL,
    "https://mainnet.base.org",
    "https://base.drpc.org",
    "https://base-rpc.publicnode.com",
  ),
  ethereum: nodes(
    process.env.ETH_RPC_URL,
    "https://ethereum-rpc.publicnode.com",
    "https://eth.drpc.org",
  ),
  bsc: nodes(
    process.env.NEXT_PUBLIC_BSC_RPC_URL,
    "https://bsc-rpc.publicnode.com",
    "https://bsc-dataseed.binance.org",
  ),
};
const NODE_TIMEOUT_MS = 3_500;
/** A node that hasn't answered by now gets company: the next one is asked too, the first answer counts. */
const NODE_PATIENCE_MS = 900;
/** After a hand-over the preferred node is tried again this much later. */
const NODE_RETRY_MS = 60_000;

/** Chains whose pools can be read here. */
export function canReadPools(slug: string): boolean {
  return !DISABLED && !!RPC_URLS[slug]?.length;
}

/** Multicall3 has the same address on all of them. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
/** Uniswap v4 StateView (getSlot0 by pool id). */
const V4_STATE_VIEW: Record<string, `0x${string}` | undefined> = {
  base: "0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71",
  ethereum: "0x7fFE42C4a5DEeA5b0feC41C94C136Cf115597227",
  bsc: "0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4",
};

const multicallAbi = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])",
]);
const poolAbi = parseAbi([
  "function slot0() view",
  "function getReserves() view",
  "function token0() view",
  "function token1() view",
  "function decimals() view",
  "function getSlot0(bytes32 poolId) view",
]);
const SLOT0 = encodeFunctionData({ abi: poolAbi, functionName: "slot0" });
const RESERVES = encodeFunctionData({ abi: poolAbi, functionName: "getReserves" });
const TOKEN0 = encodeFunctionData({ abi: poolAbi, functionName: "token0" });
const TOKEN1 = encodeFunctionData({ abi: poolAbi, functionName: "token1" });
const DECIMALS = encodeFunctionData({ abi: poolAbi, functionName: "decimals" });

type Hex = `0x${string}`;
type Call = { target: Hex; callData: Hex };
type Result = { success: boolean; returnData: Hex };

const clients = new Map<string, PublicClient>();
function clientFor(url: string): PublicClient {
  let c = clients.get(url);
  if (!c) {
    c = createPublicClient({ transport: http(url, { timeout: NODE_TIMEOUT_MS, retryCount: 0 }) });
    clients.set(url, c);
  }
  return c;
}

/** The node each chain is read from at the moment (index in its list), since when. */
const current = new Map<string, { i: number; at: number }>();

async function multicall(slug: string, calls: Call[]): Promise<readonly Result[]> {
  const urls = RPC_URLS[slug];
  if (!calls.length || !urls?.length) return [];
  const cur = current.get(slug);
  const first = cur && Date.now() - cur.at < NODE_RETRY_MS ? cur.i : 0;
  return new Promise((resolve, reject) => {
    let asked = 0;
    let waiting = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      clearTimeout(timer);
      if (done || asked >= urls.length) return;
      const i = (first + asked) % urls.length;
      asked++;
      waiting++;
      timer = setTimeout(ask, NODE_PATIENCE_MS);
      clientFor(urls[i])
        .readContract({
          address: MULTICALL3,
          abi: multicallAbi,
          functionName: "aggregate3",
          args: [calls.map((c) => ({ ...c, allowFailure: true }))],
        })
        .then(
          (res) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (i !== first) current.set(slug, { i, at: Date.now() });
            resolve(res as readonly Result[]);
          },
          (e: unknown) => {
            waiting--;
            if (done) return;
            if (asked < urls.length) ask();
            else if (!waiting) {
              done = true;
              clearTimeout(timer);
              reject(e);
            }
          },
        );
    };
    ask();
  });
}

/** The n-th 32-byte word of a result, or null when the call failed or is shorter. */
function word(r: Result | undefined, n: number): bigint | null {
  if (!r?.success || r.returnData.length < 2 + 64 * (n + 1)) return null;
  return BigInt(`0x${r.returnData.slice(2 + 64 * n, 66 + 64 * n)}`);
}
const toAddress = (w: bigint | null): Hex | null =>
  w == null ? null : (`0x${w.toString(16).padStart(40, "0").slice(-40)}` as Hex);

export type LiveBatchEntry = {
  /** Pool contract, or the 32-byte pool id of a Uniswap v4 pool (DexScreener's pairAddress). */
  pair: string;
  base: string;
  quote: string;
};

const isAddress = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);
const isPoolId = (s: string) => /^0x[0-9a-fA-F]{64}$/.test(s);
const isNative = (s: string) => /^0x0{40}$/i.test(s);

/** What never changes about a pool: which side the token is on and both decimals. null: can't be read. */
type Facts = { v4: boolean; baseIs0: boolean; dec0: number; dec1: number } | null;
const factsCache = new Map<string, Facts>();
const factsKey = (slug: string, pair: string) => `${slug}|${pair.toLowerCase()}`;
const MAX_FACTS = 20_000;

async function loadFacts(slug: string, entries: LiveBatchEntry[]) {
  const todo = entries.filter((e) => !factsCache.has(factsKey(slug, e.pair)));
  if (!todo.length) return;
  if (factsCache.size > MAX_FACTS) factsCache.clear();

  const pools = todo.filter((e) => isAddress(e.pair));
  const sides = await multicall(
    slug,
    pools.flatMap((e) => [
      { target: e.pair as Hex, callData: TOKEN0 },
      { target: e.pair as Hex, callData: TOKEN1 },
    ]),
  );
  const known = new Map<string, { t0: Hex; t1: Hex; v4: boolean }>();
  pools.forEach((e, i) => {
    const t0 = toAddress(word(sides[i * 2], 0));
    const t1 = toAddress(word(sides[i * 2 + 1], 0));
    if (t0 && t1) known.set(e.pair, { t0, t1, v4: false });
  });
  if (V4_STATE_VIEW[slug]) {
    for (const e of todo) {
      if (!isPoolId(e.pair) || !isAddress(e.base) || !isAddress(e.quote)) continue;
      // v4 sorts its two currencies by address (native ETH is the zero address)
      const [t0, t1] =
        BigInt(e.base) < BigInt(e.quote) ? [e.base, e.quote] : [e.quote, e.base];
      known.set(e.pair, { t0: t0 as Hex, t1: t1 as Hex, v4: true });
    }
  }
  const list = todo.filter((e) => known.has(e.pair));
  const decs = await multicall(
    slug,
    list.flatMap((e) => {
      const k = known.get(e.pair)!;
      return [
        { target: k.t0, callData: DECIMALS },
        { target: k.t1, callData: DECIMALS },
      ];
    }),
  );
  for (const e of todo) {
    const i = list.indexOf(e);
    const k = known.get(e.pair);
    let facts: Facts = null;
    if (k && i >= 0) {
      const dec = (t: Hex, n: number) => {
        if (isNative(t)) return 18;
        const w = word(decs[n], 0);
        return w == null || w > BigInt(36) ? null : Number(w);
      };
      const dec0 = dec(k.t0, i * 2);
      const dec1 = dec(k.t1, i * 2 + 1);
      const base = e.base.toLowerCase();
      const baseIs0 = k.t0.toLowerCase() === base;
      if (dec0 != null && dec1 != null && (baseIs0 || k.t1.toLowerCase() === base)) {
        facts = { v4: k.v4, baseIs0, dec0, dec1 };
      }
    }
    factsCache.set(factsKey(slug, e.pair), facts);
  }
}

/** quote-per-base of each pool that could be read, keyed by lowercased `pair`. */
export async function getLiveQuotesBatch(
  slug: string,
  entries: LiveBatchEntry[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!canReadPools(slug) || !entries.length) return out;
  const seen = new Set<string>();
  const list = entries.filter((e) => {
    const k = e.pair.toLowerCase();
    if (seen.has(k) || !(isAddress(e.pair) || isPoolId(e.pair))) return false;
    seen.add(k);
    return true;
  });

  await loadFacts(slug, list);
  const stateView = V4_STATE_VIEW[slug];
  const calls: Call[] = [];
  const plan: { e: LiveBatchEntry; f: NonNullable<Facts>; at: number }[] = [];
  for (const e of list) {
    const f = factsCache.get(factsKey(slug, e.pair));
    if (!f) continue;
    plan.push({ e, f, at: calls.length });
    if (f.v4 && stateView) {
      calls.push({
        target: stateView,
        callData: encodeFunctionData({ abi: poolAbi, functionName: "getSlot0", args: [e.pair as Hex] }),
      });
    } else {
      calls.push(
        { target: e.pair as Hex, callData: SLOT0 },
        { target: e.pair as Hex, callData: RESERVES },
      );
    }
  }
  const res = await multicall(slug, calls);
  for (const { e, f, at } of plan) {
    // token1 per token0, in raw integer units
    let raw: number | null = null;
    const sqrt = word(res[at], 0);
    if (sqrt != null && sqrt > BigInt(0)) {
      const q = Number(sqrt) / 2 ** 96;
      raw = q * q;
    } else if (!f.v4) {
      const r0 = word(res[at + 1], 0);
      const r1 = word(res[at + 1], 1);
      if (r0 != null && r1 != null && r0 > BigInt(0)) raw = Number(r1) / Number(r0);
    }
    if (raw == null || !(raw > 0)) continue;
    const human = raw * 10 ** (f.dec0 - f.dec1);
    const qpb = f.baseIs0 ? human : 1 / human;
    if (Number.isFinite(qpb) && qpb > 0) out.set(e.pair.toLowerCase(), qpb);
  }
  return out;
}
