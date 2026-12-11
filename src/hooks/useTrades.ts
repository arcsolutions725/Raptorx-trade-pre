import { useQuery } from "@tanstack/react-query";

export type PolymarketTrade = {
  id: string;
  market: string; // Condition ID
  asset_id: string;
  side: "BUY" | "SELL";
  size: string;
  price: string;
  maker_address: string;
  taker_address?: string;
  match_time: string;
  status: string;
  outcome?: string;
  trader_side?: "MAKER" | "TAKER";
  transaction_hash?: string;
  taker_order_id?: string;
  fee_rate_bps?: string;
  marketTitle?: string; // Will be populated by fetching market details
};

/**
 * A Polymarket wallet's trades from the public Data API (GET /api/polymarket/activity?user=, v2 trades),
 * so My orders → History needs no trading session (owner, 2026-12-08: no "Initialize Trading" step to see
 * your activity). The Data API doesn't say maker or taker, so `trader_side` stays empty.
 *
 * `id` is built from the trade itself (tx, outcome, side, size, price), not its place in the list, because
 * the volume sync (/api/polymarket/trades/sync) stores trades by it.
 */
export function useWalletTrades(walletAddress: string | undefined, enabled = true, limit = 50) {
  return useQuery({
    queryKey: ["polymarket-wallet-trades", walletAddress?.toLowerCase(), limit],
    queryFn: async (): Promise<PolymarketTrade[]> => {
      if (!walletAddress) return [];
      const res = await fetch(
        `/api/polymarket/activity?user=${encodeURIComponent(walletAddress)}&limit=${limit}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(`Polymarket trades ${res.status}`);
      const json = (await res.json()) as { trades?: Record<string, unknown>[] };
      const seen = new Map<string, number>();
      return (json.trades ?? []).map((t) => {
        const s = (k: string) => (t[k] == null ? "" : String(t[k]));
        const side = s("side").toUpperCase() === "SELL" ? "SELL" : "BUY";
        const base = [s("transactionHash") || s("timestamp"), s("asset"), side, s("size"), s("price")].join("-");
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        return {
          id: n ? `${base}-${n}` : base,
          market: s("conditionId"),
          asset_id: s("asset"),
          side,
          size: s("size"),
          price: s("price"),
          maker_address: "",
          match_time: s("timestamp"),
          status: "CONFIRMED",
          outcome: s("outcome") || undefined,
          transaction_hash: s("transactionHash") || undefined,
          marketTitle: s("title") || undefined,
        };
      });
    },
    enabled: enabled && !!walletAddress,
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}
