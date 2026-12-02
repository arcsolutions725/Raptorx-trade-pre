"use client";
/**
 * PnL of the user's RaptorX trades, and shareable PnL cards.
 *
 *   const { data } = usePnl("open");                  // PnlSummary
 *   const { data } = usePosition(tokenAddress);       // PositionDetail
 *   const { create, remove } = usePnlCards();
 *   const card = await create({ token, hideAmounts }); // then window.open(xShareUrl(card))
 *   // whole portfolio: create({ scope: "portfolio", period: "30D", theme: "night" })
 *   const { data } = usePublicCard(id);               // the public card page (no sign-in)
 */
import { usePrivy } from "@privy-io/react-auth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreatePnlCardRequest, PnlCard, PnlSummary, PositionDetail } from "@/lib/contracts/trading";
import { tradingApi, TradingApiError } from "@/lib/trading/client";

export function usePnl(status: "open" | "closed" | "all" = "all", opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<PnlSummary, TradingApiError>({
    queryKey: ["trading", "pnl", status],
    queryFn: () => tradingApi.pnl({ status }),
    enabled: ready && authenticated && (opts.enabled ?? true),
    refetchInterval: 60_000,
  });
}

export function usePosition(token: string | null | undefined) {
  const { ready, authenticated } = usePrivy();
  return useQuery<PositionDetail, TradingApiError>({
    queryKey: ["trading", "position", token?.toLowerCase()],
    queryFn: () => tradingApi.position(token!),
    enabled: ready && authenticated && !!token,
    staleTime: 30_000,
    // 404 = never traded here: nothing to keep fresh (a trade refreshes it).
    refetchInterval: (q) => (q.state.data ? 60_000 : false),
    retry: (count, err) => count < 1 && err.status >= 500,
  });
}

export function usePnlCards() {
  const qc = useQueryClient();
  const create = useMutation<PnlCard, TradingApiError, CreatePnlCardRequest>({
    mutationFn: (req) => tradingApi.createCard(req),
    onSuccess: (card) => qc.setQueryData(["trading", "card", card.id], card),
  });
  const remove = useMutation<unknown, TradingApiError, string>({
    mutationFn: (id) => tradingApi.deleteCard(id),
    onSuccess: (_r, id) => qc.removeQueries({ queryKey: ["trading", "card", id] }),
  });
  return {
    create: create.mutateAsync,
    creating: create.isPending,
    createError: create.error ?? null,
    remove: remove.mutateAsync,
    removing: remove.isPending,
  };
}

/** A shared card, for the public /pnl/[id] page (works signed out). */
export function usePublicCard(id: string | null | undefined) {
  return useQuery<PnlCard, TradingApiError>({
    queryKey: ["trading", "card", id],
    queryFn: () => tradingApi.card(id!),
    enabled: !!id,
    retry: false,
  });
}
