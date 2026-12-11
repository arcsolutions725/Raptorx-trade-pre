"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { getAddress, type Address, type PublicClient } from "viem";
import { useWallet } from "@/contexts/WalletContext";
import {
  deriveLegacyDepositWalletAddress,
  deriveSafeWalletAddress,
  pickAccountWallet,
  type PolymarketAccountWallet,
} from "@/lib/polymarket/wallets";

const STORE_KEY = (eoa: string) => `rx:polymarket:wallet:${eoa.toLowerCase()}`;

function readStored(eoa: string): PolymarketAccountWallet | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY(eoa)) ?? "null") as PolymarketAccountWallet | null;
    return v && /^0x[0-9a-fA-F]{40}$/.test(v.address) && (v.kind === "deposit" || v.kind === "safe") ? v : null;
  } catch {
    return null;
  }
}

/**
 * Which Polymarket wallet this EOA trades from (lib/polymarket/wallets pickAccountWallet): its Safe when the
 * old integration deployed one, else its Deposit Wallet. The answer never changes once known (no new Safes
 * are made, and the factory no longer deploys the older Deposit Wallet type), so it is kept per device.
 */
export async function resolvePolymarketWallet(publicClient: PublicClient, eoa: string): Promise<PolymarketAccountWallet> {
  const stored = readStored(eoa);
  if (stored) return stored;
  const signer = getAddress(eoa);
  const candidates = [deriveSafeWalletAddress(signer), deriveLegacyDepositWalletAddress(signer)];
  const codes = await Promise.all(candidates.map((address) => publicClient.getCode({ address })));
  const deployed = new Set(candidates.filter((_, i) => !!codes[i] && codes[i] !== "0x").map((a) => a.toLowerCase()));
  const wallet = pickAccountWallet(signer, (a: Address) => deployed.has(a.toLowerCase()));
  try {
    localStorage.setItem(STORE_KEY(eoa), JSON.stringify(wallet));
  } catch {
    /* storage blocked: checked again next time */
  }
  return wallet;
}

export const polymarketWalletQueryKey = (eoa: string | undefined) => ["polymarket-account-wallet", eoa?.toLowerCase()] as const;

/** The same lookup for code outside React render (the session opens with it). */
export function fetchPolymarketWallet(queryClient: QueryClient, publicClient: PublicClient, eoa: string) {
  return queryClient.ensureQueryData({
    queryKey: polymarketWalletQueryKey(eoa),
    queryFn: () => resolvePolymarketWallet(publicClient, eoa),
    staleTime: Infinity,
  });
}

export default function usePolymarketWallet(eoa: string | undefined) {
  const { publicClient } = useWallet();
  const q = useQuery({
    queryKey: polymarketWalletQueryKey(eoa),
    queryFn: () => resolvePolymarketWallet(publicClient!, eoa!),
    enabled: !!eoa && !!publicClient,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return {
    /** Balance, positions, history and deposit addresses all read this address. */
    walletAddress: q.data?.address as `0x${string}` | undefined,
    walletKind: q.data?.kind,
    isLoading: !!eoa && q.isPending,
    error: q.error,
  };
}
