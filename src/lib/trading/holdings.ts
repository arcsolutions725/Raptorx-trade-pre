/**
 * Which tokens to look for in a wallet. With an Alchemy Base RPC every token is
 * found; otherwise RaptorX checks ETH, USDC, popular Base tokens, tokens other
 * users trade here, and the user's own traded tokens (one multicall). No wallet
 * address is sent to any service other than the app's own RPC.
 */
import { prisma } from "@/lib/prisma";
import { describeError } from "@/lib/http/apiError";
import { USDC_BASE_ADDRESS, type Address } from "@/lib/contracts/trading";
import { baseRpcUrl } from "./config";

/** Popular tokens on Base (checked on-chain: scripts/check-known-tokens.mjs). */
export const POPULAR_BASE_TOKENS: readonly Address[] = [
  "0x4200000000000000000000000000000000000006", // WETH
  "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", // cbBTC
  "0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22", // cbETH
  "0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452", // wstETH
  "0xcb585250f852C6c6bf90434AB21A00f02833a4af", // cbXRP
  "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", // USDT
  "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", // DAI
  "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", // USDbC
  "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", // EURC
  "0x311935Cd80B76769bF2ecC9D8Ab7635b2139cf82", // SOL
  "0x940181a94A35A4569E4529A3CDfB74e38FD98631", // AERO
  "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", // VIRTUAL
  "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", // VVV
  "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", // MORPHO
  "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", // DEGEN
  "0x532f27101965dd16442E59d40670FaF5eBB142E4", // BRETT
  "0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4", // TOSHI
  "0x4F9Fd6Be4a90f2620860d680c0d4d5Fb53d1A825", // AIXBT
  "0x1111111111166b7FE7bd91427724B487980aFc69", // ZORA
  "0x98d0baa52b2D063E780DE12F615f963Fe8537553", // KAITO
  "0x2Da56AcB9Ea78330f947bD57C54119Debda7AF71", // Mog
  "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb", // CLANKER
  "0xA88594D404727625A9437C3f886C7643872296AE", // WELL
];
const POPULAR = new Set(POPULAR_BASE_TOKENS.map((a) => a.toLowerCase()));
export const isPopularToken = (address: string) => POPULAR.has(address.toLowerCase());

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const TRADED_TTL_MS = 10 * 60_000;
let traded: { at: number; list: string[] } | null = null;

/** Tokens traded most on RaptorX, by any user (no user data). */
async function tradedOnRaptorX(): Promise<string[]> {
  if (traded && Date.now() - traded.at < TRADED_TTL_MS) return traded.list;
  const rows = await prisma.trade.groupBy({
    by: ["tokenAddress"],
    where: { status: "CONFIRMED" },
    _count: { _all: true },
    orderBy: { _count: { tokenAddress: "desc" } },
    take: 150,
  });
  traded = { at: Date.now(), list: rows.map((r) => r.tokenAddress) };
  return traded.list;
}

/** alchemy_getTokenBalances result -> addresses with a balance (lowercase). */
export function parseAlchemyBalances(result: unknown): { tokens: string[]; pageKey: string | null } {
  const r = result as { tokenBalances?: unknown; pageKey?: unknown } | null;
  const tokens: string[] = [];
  for (const b of Array.isArray(r?.tokenBalances) ? r.tokenBalances : []) {
    const { contractAddress, tokenBalance } = (b ?? {}) as { contractAddress?: unknown; tokenBalance?: unknown };
    if (typeof contractAddress !== "string" || !ADDRESS_RE.test(contractAddress)) continue;
    if (typeof tokenBalance !== "string" || !/^0x[0-9a-fA-F]*[1-9a-fA-F][0-9a-fA-F]*$/.test(tokenBalance)) continue;
    tokens.push(contractAddress.toLowerCase());
  }
  return { tokens, pageKey: typeof r?.pageKey === "string" ? r.pageKey : null };
}

function alchemyUrl(): string | null {
  try {
    const u = new URL(baseRpcUrl());
    return u.protocol === "https:" && /(^|\.)alchemy\.com$/.test(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Every ERC-20 in the wallet, or null when the RPC can't list them. */
async function allTokensOf(wallet: Address): Promise<string[] | null> {
  const url = alchemyUrl();
  if (!url) return null;
  const out: string[] = [];
  let pageKey: string | null = null;
  try {
    for (let page = 0; page < 3; page++) {
      const res: Response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "alchemy_getTokenBalances",
          params: [wallet, "erc20", ...(pageKey ? [{ pageKey }] : [])],
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`alchemy ${res.status}`);
      const json = (await res.json()) as { result?: unknown };
      const parsed = parseAlchemyBalances(json.result);
      out.push(...parsed.tokens);
      pageKey = parsed.pageKey;
      if (!pageKey) break;
    }
    return out.slice(0, 500);
  } catch (err) {
    console.warn("[portfolio] token list unavailable:", describeError(err));
    return null;
  }
}

export interface TokensToCheck {
  /** Well-known contracts (with USDC). All lists are lowercase and don't overlap. */
  trusted: Address[];
  /** Tokens this user traded. */
  own: Address[];
  /** Tokens other users traded, and tokens found in the wallets: anyone can send those. */
  found: Address[];
  /** "all" when every token in the wallets is covered. */
  coverage: "all" | "known";
}

/** Tokens to read balances of, grouped by how far their contracts are trusted. */
export async function tokensToCheck(wallets: readonly Address[], userTraded: readonly string[]): Promise<TokensToCheck> {
  const [others, lists] = await Promise.all([
    tradedOnRaptorX().catch(() => [] as string[]),
    Promise.all(wallets.map(allTokensOf)),
  ]);
  const seen = new Set<string>();
  const take = (list: Iterable<string>) => {
    const out: Address[] = [];
    for (const a of list) {
      const k = a.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(k as Address);
    }
    return out;
  };
  return {
    trusted: take([USDC_BASE_ADDRESS, ...POPULAR]),
    own: take(userTraded),
    found: take([...others, ...lists.flatMap((l) => l ?? [])]).slice(0, 1_000),
    coverage: wallets.length > 0 && lists.every((l) => l !== null) ? "all" : "known",
  };
}

/** Airdropped scam tokens put a link or a call to action in their name. */
export function looksLikeSpam(symbol: string, name: string): boolean {
  const text = `${symbol} ${name}`.toLowerCase();
  return (
    /(https?:|www\.|t\.me|\b[a-z0-9-]+\.(com|net|org|io|xyz|app|fi|gg|co|me|link|site|top|vip|pro|cc|ru|cn|info|live|finance|claims?)\b)/.test(text) ||
    /\b(claim|airdrop|reward|voucher|visit|bonus|giveaway)\b/.test(text)
  );
}

/** A token the user never traded is listed only with a real market behind it. */
export const MIN_LISTED_LIQUIDITY_USD = 10_000;
