/**
 * Coins found at the user's address on the origin networks, from Alchemy's
 * Portfolio API "Tokens By Wallet" answer
 * (https://www.alchemy.com/docs/data/portfolio-apis/portfolio-api-endpoints/portfolio-api-endpoints/get-tokens-by-address).
 * Pure: no network, so it can be tested.
 */
import type { Address } from "@/lib/contracts/trading";
import { ORIGIN_CHAINS, isKeptToken } from "./chains";

export interface FoundCoin {
  chainId: number;
  /** null: the network's own coin */
  token: Address | null;
  symbol: string;
  name: string;
  decimals: number;
  balance: bigint;
  /** USD per whole coin; null when Alchemy has no price. */
  priceUsd: number | null;
  logo: string | null;
}

const BY_SLUG = new Map(ORIGIN_CHAINS.map((c) => [c.alchemy, c]));

/**
 * Airdropped spam usually advertises a site or a "claim" in its name or symbol.
 * Those are never touched (approving or selling them only wastes gas).
 */
export function looksLikeSpam(symbol: string, name: string): boolean {
  const s = `${symbol} ${name}`;
  return /https?:|www\.|\.(com|io|org|net|xyz|app|site|top|vip|live|club)\b|t\.me|claim|airdrop|visit|reward|voucher|bonus|\$\s*\d/i.test(s);
}

function parseBalance(v: unknown): bigint | null {
  if (typeof v !== "string") return null;
  try {
    if (/^0x[0-9a-fA-F]{1,64}$/.test(v)) return BigInt(v);
    if (/^[0-9]{1,78}$/.test(v)) return BigInt(v);
  } catch {
    /* fall through */
  }
  return null;
}

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[^\p{L}\p{N} ._\-+$()/]/gu, "").trim().slice(0, max) : "";

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The coins in one answer: on our origin networks, a balance above 0, not
 * kept for RaptorX's prediction markets, not spam. `failedNetworks` are the
 * networks Alchemy couldn't read this time (error.partialErrors).
 */
export function coinsFromAlchemy(json: any): {
  coins: FoundCoin[];
  /** Own-coin balance per network (kept coins included): for the gas check where the wallet pays gas. */
  nativeBalances: Map<number, bigint>;
  failedNetworks: string[];
} {
  const coins: FoundCoin[] = [];
  const nativeBalances = new Map<number, bigint>();
  const tokens: any[] = Array.isArray(json?.data?.tokens) ? json.data.tokens : [];
  for (const t of tokens) {
    const chain = BY_SLUG.get(String(t?.network ?? ""));
    if (!chain) continue;
    const native = t?.tokenAddress === null || t?.tokenAddress === undefined;
    const token = native ? null : String(t.tokenAddress);
    if (token !== null && !/^0x[0-9a-fA-F]{40}$/.test(token)) continue;
    const balance = parseBalance(t?.tokenBalance);
    if (native && balance !== null) nativeBalances.set(chain.id, balance);
    if (t?.error) continue; // Alchemy couldn't read this coin's details
    if (isKeptToken(chain.id, token)) continue;
    if (balance === null || balance <= BigInt(0)) continue;

    const meta = t?.tokenMetadata ?? {};
    const decimals = native ? 18 : Number(meta.decimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
    const symbol = native ? chain.nativeSymbol : clean(meta.symbol, 16);
    const name = native ? chain.nativeSymbol : clean(meta.name, 40) || symbol;
    if (!symbol) continue;
    if (!native && (looksLikeSpam(String(meta.symbol ?? ""), String(meta.name ?? "")))) continue;

    const usd = Array.isArray(t?.tokenPrices) ? t.tokenPrices.find((p: any) => String(p?.currency).toLowerCase() === "usd") : null;
    const price = usd ? Number(usd.value) : NaN;
    const logo = typeof meta.logo === "string" && /^https:\/\/[^\s"'<>]+$/.test(meta.logo) ? meta.logo : null;

    coins.push({
      chainId: chain.id,
      token: token ? (token.toLowerCase() as Address) : null,
      symbol,
      name,
      decimals,
      balance,
      priceUsd: Number.isFinite(price) && price > 0 ? price : null,
      logo,
    });
  }
  const failedNetworks: string[] = Array.isArray(json?.error?.partialErrors)
    ? json.error.partialErrors.map((e: any) => String(e?.network ?? "")).filter((n: string) => BY_SLUG.has(n))
    : [];
  return { coins, nativeBalances, failedNetworks };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** USD value of `amount` base units at `priceUsd` per whole coin (null without a price). */
export function usdOf(amount: bigint, decimals: number, priceUsd: number | null): number | null {
  if (priceUsd === null) return null;
  // whole and fractional parts separately, so huge balances keep their precision
  const unit = BigInt(10) ** BigInt(decimals);
  const whole = Number(amount / unit);
  const frac = Number(amount % unit) / Number(unit);
  const v = (whole + frac) * priceUsd;
  return Number.isFinite(v) ? v : null;
}

/** What may be converted: the balance, less the gas reserve on networks where the wallet pays its own gas. */
export function convertibleAmount(balance: bigint, native: boolean, gasReserve: bigint | undefined): bigint {
  if (!native || !gasReserve) return balance;
  return balance > gasReserve ? balance - gasReserve : BigInt(0);
}
