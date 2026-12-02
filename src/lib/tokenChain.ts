/**
 * RaptorX lists, reports on and trades Base tokens only. Reports saved before that can still be
 * about a token on another chain: these helpers read their chain labels, so an old report keeps
 * its badge and stays readable (it just can't be traded or generated again here).
 */

export type TokenChain = "base" | "solana" | "ethereum" | "bsc" | "monad" | "robinhood";

export const TOKEN_CHAIN_META: Record<TokenChain, { label: string; src: string }> = {
  base: { label: "Base", src: "/images/brands/base.webp" },
  solana: { label: "Solana", src: "/images/solana.png" },
  ethereum: { label: "Ethereum", src: "/images/ETH_light_logo.webp" },
  bsc: { label: "BNB Chain", src: "/images/bnbchain.png" },
  monad: { label: "Monad", src: "/images/monad.png" },
  robinhood: { label: "Robinhood", src: "/images/robinhood.png" },
};

/** Any chain label we might hold (token `chainId`, `Report.chain`, URL segment, numeric id). */
export function normalizeTokenChain(raw?: string | number | null): TokenChain | undefined {
  const c = String(raw ?? "").trim().toLowerCase();
  if (!c) return undefined;
  if (c === "base" || c === "8453") return "base";
  if (c === "solana" || c === "sol" || c === "101" || c === "1151111081099710") return "solana";
  if (c === "ethereum" || c === "eth" || c === "1") return "ethereum";
  if (c === "bsc" || c === "bnb" || c === "binance" || c === "56") return "bsc";
  if (c === "monad" || c === "10143") return "monad";
  if (c === "robinhood" || c === "4663") return "robinhood";
  return undefined;
}

/** URL segment of a chain (BNB Chain is `bnb`). */
export const tokenChainSlug = (chain: TokenChain): string => (chain === "bsc" ? "bnb" : chain);

const isEvmAddress = (a: string) => /^0x[a-fA-F0-9]{40}$/.test(a);

/**
 * The chain of a saved report. `Report.chain` is `@default("solana")`, so "solana" over an 0x
 * address is a mis-stored default, never a fact.
 */
export function reportTokenChain(report: {
  contractAddress?: string | null;
  chain?: string | null;
  dexChainId?: string | null;
}): TokenChain | undefined {
  const address = (report.contractAddress ?? "").trim();
  const fromDex = normalizeTokenChain(report.dexChainId);
  if (fromDex) return fromDex;
  const stored = normalizeTokenChain(report.chain);
  if (stored && !(stored === "solana" && isEvmAddress(address))) return stored;
  if (address && !isEvmAddress(address)) return "solana";
  return undefined;
}
