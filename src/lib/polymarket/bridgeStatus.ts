/**
 * Polymarket's bridge status (GET bridge.polymarket.com/status/<deposit address>, docs: trading/bridge/status),
 * turned into the one line the Deposit tab shows. A deposit takes a few minutes: the bridge swaps what was sent,
 * moves it to Polygon and converts it into pUSD, and until then the trading cash doesn't change.
 *
 * Pure (tested in bridgeStatus.test.mjs).
 */

export type BridgeTx = {
  fromChainId?: string;
  fromTokenAddress?: string;
  fromAmountBaseUnit?: string;
  toChainId?: string;
  toTokenAddress?: string;
  status?: string;
  txHash?: string;
  /** Only once the transfer has started processing. */
  createdTimeMs?: number;
};

/** The bridge's chain ids (GET /supported-assets). */
const CHAIN_NAMES: Record<string, string> = {
  "1": "Ethereum",
  "10": "Optimism",
  "56": "BNB Chain",
  "137": "Polygon",
  "143": "Monad",
  "999": "HyperEVM",
  "1337": "Hyperliquid",
  "4663": "Robinhood Chain",
  "8453": "Base",
  "29780": "Lightning",
  "42161": "Arbitrum",
  "57073": "Ink",
  "8253038": "Bitcoin",
  "728126428": "Tron",
  "1151111081099710": "Solana",
};

export function bridgeChainName(chainId: string | undefined): string {
  return (chainId && CHAIN_NAMES[chainId]) || "another network";
}

const PENDING = new Set(["DEPOSIT_DETECTED", "PROCESSING", "ORIGIN_TX_CONFIRMED", "SUBMITTED"]);

/** A finished deposit is mentioned for this long. */
export const BRIDGE_RECENT_MS = 15 * 60_000;

export type DepositNotice =
  | { kind: "pending"; chain: string }
  | { kind: "arrived"; chain: string }
  | { kind: "failed"; chain: string }
  | null;

/**
 * Where the newest deposit stands. One deposit can show as two transfers: from the network it was sent on, then a
 * step on Polygon into pUSD. The network named is the one the user sent from (not that Polygon step), unless the
 * deposit itself came from Polygon.
 */
export function depositNotice(txs: readonly BridgeTx[], nowMs: number): DepositNotice {
  if (!txs.length) return null;
  const sourceChain = (group: readonly BridgeTx[]) =>
    bridgeChainName((group.find((t) => t.fromChainId !== "137") ?? group[0])?.fromChainId);

  const pending = txs.filter((t) => PENDING.has(t.status ?? ""));
  if (pending.length) return { kind: "pending", chain: sourceChain(pending) };

  const recent = txs.filter(
    (t) => typeof t.createdTimeMs === "number" && nowMs - t.createdTimeMs >= 0 && nowMs - t.createdTimeMs < BRIDGE_RECENT_MS,
  );
  if (!recent.length) return null;
  const newest = [...recent].sort((a, b) => (b.createdTimeMs ?? 0) - (a.createdTimeMs ?? 0));
  if (newest[0]?.status === "FAILED") return { kind: "failed", chain: sourceChain(newest) };
  if (newest.some((t) => t.status === "COMPLETED")) return { kind: "arrived", chain: sourceChain(newest) };
  return null;
}

/** Deposit addresses the status route accepts (EVM, Solana, Bitcoin, Tron). */
export function isBridgeDepositAddress(a: string): boolean {
  return (
    /^0x[0-9a-fA-F]{40}$/.test(a) ||
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) ||
    /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(a) ||
    /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)
  );
}
