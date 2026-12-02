"use client";
/**
 * The portfolio page: holdings, value and PnL of the user's wallets on Base,
 * the chart, and the numbers for the share dialog.
 *
 *   const { data } = usePortfolio("all");                       // PortfolioSummary
 *   const { data } = usePortfolioHistory("all", "30D");         // PortfolioHistory (Value and PNL)
 *   const { data } = usePortfolioPerformance("all", "30D");     // PortfolioPerformance (card preview)
 *   const { create } = usePnlCards();                           // usePnl.ts: makes the shared card
 *   const card = await create({ scope: "portfolio", period: "30D", theme: "gold" });
 *
 * `wallet` is "all" or an address from PortfolioSummary.wallets. Wallets with
 * canTrade false (MetaMask, ...) are read-only here.
 */
import { usePrivy } from "@privy-io/react-auth";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  PortfolioHistory,
  PortfolioPerformance,
  PortfolioRange,
  PortfolioSummary,
} from "@/lib/contracts/portfolio";
import type { PnlPeriod } from "@/lib/contracts/trading";
import { tradingApi, TradingApiError } from "@/lib/trading/client";

const retry = (count: number, err: TradingApiError) => count < 1 && err.status >= 500;

export function usePortfolio(wallet: string = "all", opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<PortfolioSummary, TradingApiError>({
    queryKey: ["trading", "portfolio", "summary", wallet.toLowerCase()],
    queryFn: () => tradingApi.portfolio({ wallet }),
    enabled: ready && authenticated && (opts.enabled ?? true),
    refetchInterval: 60_000,
    // Keep the numbers on screen while another wallet's load.
    placeholderData: keepPreviousData,
    retry,
  });
}

export function usePortfolioHistory(wallet: string, range: PortfolioRange, opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<PortfolioHistory, TradingApiError>({
    queryKey: ["trading", "portfolio", "history", wallet.toLowerCase(), range],
    queryFn: () => tradingApi.portfolioHistory({ wallet, range }),
    enabled: ready && authenticated && (opts.enabled ?? true),
    staleTime: 60_000,
    // Keep the old line on screen while another range loads.
    placeholderData: keepPreviousData,
    retry,
  });
}

export function usePortfolioPerformance(wallet: string, period: PnlPeriod, opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<PortfolioPerformance, TradingApiError>({
    queryKey: ["trading", "portfolio", "performance", wallet.toLowerCase(), period],
    queryFn: () => tradingApi.portfolioPerformance({ wallet, period }),
    enabled: ready && authenticated && (opts.enabled ?? true),
    staleTime: 30_000,
    retry,
  });
}
