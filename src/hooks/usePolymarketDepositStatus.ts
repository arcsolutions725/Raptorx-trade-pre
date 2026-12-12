"use client";

import { useQuery } from "@tanstack/react-query";
import { depositNotice, type BridgeTx, type DepositNotice } from "@/lib/polymarket/bridgeStatus";

/**
 * Where the newest deposit into these Polymarket deposit addresses stands (lib/polymarket/bridgeStatus), read
 * every 15 s while the Deposit tab is open. Null when nothing is moving or just arrived.
 */
export function usePolymarketDepositStatus(addresses: ReadonlyArray<string | null | undefined>, enabled: boolean): DepositNotice {
  const list = addresses.filter((a): a is string => !!a);
  const q = useQuery({
    queryKey: ["polymarket-deposit-status", ...list],
    queryFn: async (): Promise<BridgeTx[]> => {
      const qs = new URLSearchParams();
      for (const a of list) qs.append("address", a);
      const res = await fetch(`/api/polymarket/deposit-status?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`deposit status ${res.status}`);
      return ((await res.json()) as { transactions?: BridgeTx[] }).transactions ?? [];
    },
    enabled: enabled && list.length > 0,
    refetchInterval: 15_000,
    staleTime: 0,
    retry: 1,
  });
  return q.data ? depositNotice(q.data, Date.now()) : null;
}
