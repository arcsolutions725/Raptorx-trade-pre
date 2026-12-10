"use client";

import { useCallback, useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { providers } from "ethers";
import { authenticatePredictFun } from "@/lib/predictfun/predictFunClientAuth";
import {
  parsePredictFunOpenOrders,
  readPredictFunRemoveResult,
  type PredictFunOpenOrder,
  type PredictFunRemoveResult,
} from "@/lib/predictfun/predictFunOpenOrders";

export const PREDICT_FUN_OPEN_ORDERS_KEY = "predictfun-open-orders";

class PredictFunRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/**
 * The signed-in wallet's open orders (GET /v1/orders?status=OPEN needs the wallet's JWT). `owner` is the wallet or
 * Predict account that signs the orders; `marketId` narrows to one market (the market page).
 */
export function usePredictFunOpenOrders(args: {
  jwt: string | null;
  owner: string | null;
  marketId?: string | null;
  enabled: boolean;
}) {
  const { jwt, owner, marketId, enabled } = args;
  const query = useQuery({
    queryKey: [PREDICT_FUN_OPEN_ORDERS_KEY, owner?.toLowerCase() ?? null, jwt],
    enabled: enabled && !!jwt && !!owner,
    queryFn: async () => {
      const res = await fetch("/api/predictfun/orders?status=OPEN&first=150", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${jwt}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new PredictFunRequestError(
          String((json as { error?: unknown })?.error ?? "Couldn't load your open orders. Try again."),
          res.status
        );
      }
      return json;
    },
    staleTime: 5_000,
    refetchInterval: 15_000,
    retry: (count, err) => !(err instanceof PredictFunRequestError && err.status === 401) && count < 2,
  });

  const orders = useMemo<PredictFunOpenOrder[]>(
    () => (query.data ? parsePredictFunOpenOrders(query.data, { owner, marketId }) : []),
    [query.data, owner, marketId]
  );
  const error = query.error as Error | null;
  const sessionExpired = error instanceof PredictFunRequestError && error.status === 401;

  return {
    orders,
    isLoading: query.isLoading && query.fetchStatus !== "idle",
    error: sessionExpired ? null : error,
    /** The saved sign-in no longer works: show the sign-in prompt again. */
    sessionExpired,
    refetch: query.refetch,
  };
}

async function postRemove(jwt: string, ids: string[]): Promise<Response> {
  return fetch("/api/predictfun/orders/remove", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
    body: JSON.stringify({ ids }),
  });
}

/**
 * Cancel = remove from Predict's book through the API (free, no transaction, no chain switch). The sign-in happens
 * inside the click when the saved one is missing or expired; a 401 signs in again once.
 */
export function usePredictFunCancelOrders(signer: providers.JsonRpcSigner | null) {
  const queryClient = useQueryClient();
  const [cancelingIds, setCancelingIds] = useState<ReadonlySet<string>>(() => new Set());

  const cancel = useCallback(
    async (ids: string[]): Promise<PredictFunRemoveResult> => {
      if (!signer) throw new Error("Your wallet is still loading. Try again in a moment.");
      setCancelingIds((prev) => new Set([...prev, ...ids]));
      try {
        let auth = await authenticatePredictFun(signer);
        let res = await postRemove(auth.jwt, ids);
        if (res.status === 401) {
          auth = await authenticatePredictFun(signer, { forceRefresh: true });
          res = await postRemove(auth.jwt, ids);
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            res.status === 401
              ? "Predict.fun didn't accept the cancel for this wallet. Reload the page and try again."
              : String((json as { error?: unknown })?.error ?? "Cancel failed. Try again.")
          );
        }
        return readPredictFunRemoveResult(json, ids);
      } finally {
        setCancelingIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        void queryClient.invalidateQueries({ queryKey: [PREDICT_FUN_OPEN_ORDERS_KEY] });
        void queryClient.invalidateQueries({ queryKey: ["predictfun-orders-history"] });
      }
    },
    [signer, queryClient]
  );

  return { cancel, cancelingIds };
}

async function fetchPredictFunMarketMeta(marketId: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`/api/predictfun/market-details?id=${encodeURIComponent(marketId)}`, { cache: "no-store" });
  if (!res.ok) return null;
  const json = await res.json();
  const raw = json?.rawEventData ?? json?.data;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/** Title, slug and outcomes of each market id (shares the positions popup's cache key). */
export function usePredictFunMarketMetaByIds(marketIds: string[], enabled: boolean) {
  const ids = useMemo(
    () => [...new Set(marketIds.filter((id) => /^\d+$/.test(id)))].slice(0, 25),
    [marketIds]
  );
  const queries = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["predictfun-position-market-meta", id],
      enabled: enabled && !!id,
      queryFn: () => fetchPredictFunMarketMeta(id),
      staleTime: 60_000,
    })),
  });
  return useMemo(() => {
    const map = new Map<string, Record<string, unknown>>();
    ids.forEach((id, i) => {
      const data = queries[i]?.data;
      if (data) map.set(id, data);
    });
    return map;
  }, [ids, queries]);
}
