"use client";

import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@/contexts/WalletContext";
import {
  flattenLimitlessPositions,
  limitlessLiveOrders,
  type LimitlessLiveOrder,
} from "@/lib/limitless/positions";

export type { LimitlessLiveOrder };

/** Trade item from Limitless GET /portfolio/trades (shape may vary by API) */
export type LimitlessTrade = {
  id?: string;
  marketSlug?: string;
  market?: string;
  side?: string;
  outcome?: string;
  /** e.g. "won", "Market Buy" from API action/strategy */
  action?: string;
  price?: number | string;
  size?: number | string;
  amount?: number | string;
  timestamp?: number | string;
  createdAt?: string;
  [key: string]: unknown;
};

/** Position row from Limitless's public positions (lib/limitless/positions LimitlessPositionRow). */
export type LimitlessPosition = {
  id?: string;
  marketSlug?: string;
  market?: string;
  outcome?: string;
  /** Shares held (tokensBalance). */
  shares?: number;
  /** Same as shares. */
  size?: number | string;
  balance?: number | string;
  tokenId?: string;
  /** Market status e.g. FUNDED, CLOSED, RESOLVED */
  status?: string;
  /** Whether the market is closed (true = show "Yes", false = show "No") */
  marketClosed?: boolean;
  /** Resolved/closed value (e.g. realisedPnl or value when market closed) */
  closed?: string | number;
  /** Market expiration/deadline (ISO or display string) */
  expirationDate?: string | null;
  /** Rewards for this CLOB position */
  rewards?: string | number | Record<string, unknown> | null;
  [key: string]: unknown;
};

type LimitlessPortfolioTradesParams = {
  limit?: number;
  cursor?: string;
  enabled?: boolean;
};

export function useLimitlessPortfolioTrades({
  limit = 50,
  cursor,
  enabled = true,
}: LimitlessPortfolioTradesParams = {}) {
  // the wallet's public Limitless history: no Limitless sign-in (owner, 2026-12-08)
  const { eoaAddress } = useWallet();
  const account = eoaAddress ?? undefined;
  const queryEnabled = enabled && !!account;

  return useQuery({
    queryKey: ["limitless-portfolio-trades", account?.toLowerCase() ?? "none", limit, cursor],
    queryFn: async (): Promise<{ trades: LimitlessTrade[]; cursor?: string }> => {
      if (!account) return { trades: [] };
      const params = new URLSearchParams();
      params.set("account", account);
      params.set("limit", String(limit));
      if (cursor) params.set("cursor", cursor);
      const url = `/api/limitless/portfolio/trades?${params.toString()}`;
      const res = await fetch(url, { method: "GET", cache: "no-store" });
      if (!res.ok) {
        const errText = await res.text();
        const err = (() => {
          try {
            return JSON.parse(errText) as { error?: string };
          } catch {
            return { error: errText };
          }
        })();
        throw new Error((err as { error?: string }).error ?? `Trades ${res.status}`);
      }
      const data = (await res.json()) as
        | {
            trades?: LimitlessTrade[];
            data?: any[];
            cursor?: string;
            totalCount?: number;
          }
        | LimitlessTrade[];

      let trades: LimitlessTrade[] = [];
      let nextCursor: string | undefined;

      if (Array.isArray(data)) {
        trades = data;
      } else if (Array.isArray(data.trades)) {
        trades = data.trades;
        nextCursor = data.cursor;
      } else if (Array.isArray(data.data)) {
        // portfolio/history style: data: [{ market, outcomeTokenPrice, outcomeTokenAmount, outcomeIndex, blockTimestamp, ... }]
        trades = (data.data as any[]).map((item) => {
          const market = item.market ?? {};
          const outcomeIndex = item.outcomeIndex as number | undefined;
          const outcome =
            outcomeIndex === 0 ? "Yes" : outcomeIndex === 1 ? "No" : item.outcome ?? "";
          const price = item.outcomeTokenPrice ?? item.price;
          const size =
            item.outcomeTokenAmount ??
            (Array.isArray(item.outcomeTokenAmounts) && outcomeIndex != null
              ? item.outcomeTokenAmounts[outcomeIndex]
              : item.size);
          // collateralAmount = actual USDC spent/received (after fees); outcomeTokenAmount = shares
          const amount = item.collateralAmount ?? item.amount;
          const timestamp = item.blockTimestamp ?? item.timestamp;
          const action = item.action ?? item.strategy;
          return {
            id: (item.transactionHash ?? String(timestamp ?? "")) as string,
            marketSlug: market.slug,
            market: market.title ?? market.slug,
            outcome,
            action,
            price,
            size,
            amount,
            timestamp,
          } as LimitlessTrade;
        });
        nextCursor = undefined;
      }

      return { trades, cursor: nextCursor };
    },
    enabled: queryEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

type LimitlessPortfolioPositionsParams = {
  enabled?: boolean;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The wallet's public Limitless portfolio (GET /portfolio/{account}/positions): positions and live orders. */
function usePublicLimitlessPortfolio<T>(enabled: boolean, select: (payload: any) => T) {
  // by wallet address: no Limitless sign-in (owner, 2026-12-08)
  const { eoaAddress } = useWallet();
  const account = eoaAddress ?? undefined;
  return useQuery({
    queryKey: ["limitless-portfolio-positions", account?.toLowerCase() ?? "none"],
    queryFn: async (): Promise<any> => {
      if (!account) return null;
      const url = `/api/limitless/portfolio/positions?account=${encodeURIComponent(account)}`;
      const res = await fetch(url, { method: "GET", cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Positions ${res.status}`);
      }
      return res.json();
    },
    select,
    enabled: enabled && !!account,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* stable selectors: React Query re-runs `select` when its identity changes */
const selectPositions = (payload: unknown) => flattenLimitlessPositions(payload) as unknown as LimitlessPosition[];
const selectLiveOrders = (payload: unknown) => limitlessLiveOrders(payload);

/** One row per outcome held; `size` = `shares` from tokensBalance (lib/limitless/positions). */
export function useLimitlessPortfolioPositions({
  enabled = true,
}: LimitlessPortfolioPositionsParams = {}) {
  return usePublicLimitlessPortfolio<LimitlessPosition[]>(enabled, selectPositions);
}

/** The wallet's resting orders in every market (each market entry's orders.liveOrders), newest first. */
export function useLimitlessOpenOrders({ enabled = true }: { enabled?: boolean } = {}) {
  return usePublicLimitlessPortfolio<LimitlessLiveOrder[]>(enabled, selectLiveOrders);
}
