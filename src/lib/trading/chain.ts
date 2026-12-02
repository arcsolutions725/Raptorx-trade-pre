/**
 * Reads from Base: token metadata and balances (multicall), transactions and
 * receipts. Server only.
 */
import { createPublicClient, erc20Abi, http, parseAbi, type PublicClient } from "viem";
import { base } from "viem/chains";
import { NATIVE_ETH_ADDRESS, type Address } from "@/lib/contracts/trading";
import { baseRpcUrl } from "./config";

let client: PublicClient | null = null;

export function baseClient(): PublicClient {
  client ??= createPublicClient({
    chain: base,
    transport: http(baseRpcUrl(), { timeout: 10_000, retryCount: 3, retryDelay: 250, batch: { batchSize: 50 } }),
    batch: { multicall: true },
  }) as PublicClient;
  return client;
}

export const isNative = (address: string) =>
  address.toLowerCase() === NATIVE_ETH_ADDRESS.toLowerCase();

export interface OnChainTokenMeta {
  symbol: string;
  name: string;
  decimals: number;
}

/**
 * Symbol, name and decimals read from the token contract; null if it isn't an
 * ERC-20. Throws when the RPC can't be reached (so callers don't mistake an
 * outage for "not a token").
 */
export async function readTokenMeta(address: Address): Promise<OnChainTokenMeta | null> {
  const c = baseClient();
  const code = await c.getCode({ address });
  if (!code || code === "0x") return null; // not a contract
  const [symbol, name, decimals] = await Promise.all([
    c.readContract({ address, abi: erc20Abi, functionName: "symbol" }).catch(() => null),
    c.readContract({ address, abi: erc20Abi, functionName: "name" }).catch(() => null),
    c.readContract({ address, abi: erc20Abi, functionName: "decimals" }).catch(() => null),
  ]);
  if (decimals == null || decimals > 36) return null;
  return {
    symbol: cleanText(symbol, 16) || "UNKNOWN",
    name: cleanText(name, 64) || cleanText(symbol, 16) || "Unknown token",
    decimals: Number(decimals),
  };
}

/** Token names are attacker-controlled: keep printable text only, bounded. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, "").trim().slice(0, max);
}

export interface WalletRead {
  native: bigint;
  /** Lowercase address -> balance. A token that couldn't be read is missing. */
  tokens: Map<string, bigint>;
}

const ethBalanceAbi = parseAbi(["function getEthBalance(address addr) view returns (uint256 balance)"]);
/** Calldata per multicall, in bytes: about 330 balance reads in one RPC call. */
const MULTICALL_BYTES = 12_000;

/**
 * Balances of several wallets in as few RPC calls as possible. `trusted` tokens
 * are read together with ETH; each group in `others` is read on its own, so a
 * hostile token contract (e.g. one that burns all the gas) can't make ETH or
 * known tokens unreadable. A wallet whose ETH balance can't be read is null.
 */
export async function readWallets(
  wallets: readonly Address[],
  trusted: readonly Address[],
  others: readonly (readonly Address[])[] = [],
): Promise<(WalletRead | null)[]> {
  if (!wallets.length) return [];
  const c = baseClient();
  const multicall3 = base.contracts.multicall3.address;
  const balanceOf = (wallet: Address, address: Address) =>
    ({ address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }) as const;

  const first = wallets.flatMap((w) => [
    { address: multicall3, abi: ethBalanceAbi, functionName: "getEthBalance", args: [w] } as const,
    ...trusted.map((t) => balanceOf(w, t)),
  ]);
  const rest = others.filter((g) => g.length > 0);
  const [main, ...groups] = await Promise.all([
    c.multicall({ contracts: first, allowFailure: true, batchSize: MULTICALL_BYTES }),
    ...rest.map((g) =>
      c
        .multicall({ contracts: wallets.flatMap((w) => g.map((t) => balanceOf(w, t))), allowFailure: true, batchSize: MULTICALL_BYTES })
        .catch(() => null),
    ),
  ]);

  const width = trusted.length + 1;
  return wallets.map((_, i) => {
    const eth = main[i * width];
    if (eth?.status !== "success") return null;
    const tokens = new Map<string, bigint>();
    trusted.forEach((t, k) => {
      const r = main[i * width + 1 + k];
      if (r?.status === "success") tokens.set(t.toLowerCase(), r.result as bigint);
    });
    rest.forEach((g, n) => {
      g.forEach((t, k) => {
        const r = groups[n]?.[i * g.length + k];
        if (r?.status === "success") tokens.set(t.toLowerCase(), r.result as bigint);
      });
    });
    return { native: eth.result as bigint, tokens };
  });
}

/** Balances of one wallet: native ETH plus the given ERC-20s (base units). */
export async function readBalances(
  wallet: Address,
  tokens: readonly Address[],
): Promise<{ native: bigint; tokens: Map<string, bigint> }> {
  const c = baseClient();
  const erc20s = tokens.filter((t) => !isNative(t));
  const [native, results] = await Promise.all([
    c.getBalance({ address: wallet }),
    erc20s.length
      ? c.multicall({
          contracts: erc20s.map((address) => ({
            address,
            abi: erc20Abi,
            functionName: "balanceOf" as const,
            args: [wallet] as const,
          })),
          allowFailure: true,
        })
      : Promise.resolve([]),
  ]);
  const out = new Map<string, bigint>();
  erc20s.forEach((t, i) => {
    const r = results[i];
    if (r && r.status === "success") out.set(t.toLowerCase(), r.result as bigint);
  });
  return { native, tokens: out };
}
