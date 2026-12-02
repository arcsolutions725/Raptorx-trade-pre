"use client";
/**
 * The signed-in user's Base trading wallet(s) and balances.
 *
 * On sign-in it calls wallet sync once: the server reads the user's wallets
 * from Privy (creating a Base wallet if they have none) and returns them. The
 * wallet list never comes from the browser.
 *
 *   const { overview, activeAddress, balances, setActive, refresh } = useTradingWallet();
 *
 * Pass { token } to also get that token's balance (and decimals), even when the
 * user never traded it: it is then always in balances.tokens. Pass
 * { enabled: false } while nothing on screen needs it.
 */
import { useCallback, useEffect, useRef } from "react";
import { usePrivy, useUser } from "@privy-io/react-auth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WalletBalances, WalletOverview } from "@/lib/contracts/trading";
import { tradingApi, TradingApiError } from "@/lib/trading/client";

export const tradingKeys = {
  wallet: ["trading", "wallet"] as const,
  balances: ["trading", "balances"] as const,
  pnl: (status: string) => ["trading", "pnl", status] as const,
  position: (token: string) => ["trading", "position", token.toLowerCase()] as const,
  trades: (token?: string) => ["trading", "trades", token?.toLowerCase() ?? "all"] as const,
};

/** Wallets already asked for on this page, so several panels don't ask at once. */
const asked = new Set<string>();
/** Privy's user read can lag a change by about 10 s: ask again a few times. */
const REFRESH_AT_MS = [0, 4_000, 12_000];

/**
 * A wallet the server has just made for the user isn't in this browser's Privy session yet, so
 * Privy couldn't sign with it until the page is reloaded: refresh the session's user.
 */
function useWalletInSession(address: string | null) {
  const { user, refreshUser } = useUser();
  const known =
    !address ||
    !user ||
    user.linkedAccounts.some((a) => a.type === "wallet" && a.address?.toLowerCase() === address.toLowerCase());
  const refreshRef = useRef(refreshUser);
  refreshRef.current = refreshUser;
  const knownRef = useRef(known);
  knownRef.current = known;
  useEffect(() => {
    if (known || !address || asked.has(address)) return;
    asked.add(address);
    for (const ms of REFRESH_AT_MS) {
      setTimeout(() => {
        if (!knownRef.current) void refreshRef.current().catch(() => undefined);
      }, ms);
    }
  }, [known, address]);
}

export function useTradingWallet(opts: { token?: string | null; enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  const qc = useQueryClient();
  const enabled = ready && authenticated && (opts.enabled ?? true);

  // First load = sync (creates the wallet for new and existing accounts).
  const overviewQuery = useQuery<WalletOverview, TradingApiError>({
    queryKey: tradingKeys.wallet,
    queryFn: () => tradingApi.syncWallet(),
    enabled,
    staleTime: 5 * 60_000,
    // 401 right after sign-up: the account row is still being created.
    retry: (count, err) => count < 3 && (err.status >= 500 || err.status === 401),
    retryDelay: 1_500,
  });

  const activeAddress = overviewQuery.data?.activeAddress ?? null;
  useWalletInSession(enabled ? activeAddress : null);

  const balancesQuery = useQuery<WalletBalances, TradingApiError>({
    queryKey: [...tradingKeys.balances, activeAddress, opts.token?.toLowerCase() ?? null],
    queryFn: () => tradingApi.balances(opts.token ? { token: opts.token } : {}),
    enabled: enabled && !!activeAddress,
    refetchInterval: 30_000,
  });

  const setActiveMutation = useMutation<WalletOverview, TradingApiError, string>({
    mutationFn: (address) => tradingApi.setActiveWallet({ address }),
    onSuccess: (overview) => {
      qc.setQueryData(tradingKeys.wallet, overview);
      void qc.invalidateQueries({ queryKey: tradingKeys.balances });
    },
  });

  /** Re-reads wallets from Privy (call after an import). */
  const resync = useCallback(async () => {
    const overview = await tradingApi.syncWallet();
    qc.setQueryData(tradingKeys.wallet, overview);
    void qc.invalidateQueries({ queryKey: tradingKeys.balances });
    return overview;
  }, [qc]);

  return {
    /** All of the user's Base wallets, with the active one marked. */
    overview: overviewQuery.data ?? null,
    activeAddress,
    isLoading: overviewQuery.isLoading,
    error: overviewQuery.error ?? null,
    balances: balancesQuery.data ?? null,
    balancesLoading: balancesQuery.isLoading,
    refreshBalances: () => balancesQuery.refetch(),
    /** Make another of the user's wallets the trading wallet. */
    setActive: setActiveMutation.mutateAsync,
    settingActive: setActiveMutation.isPending,
    resync,
  };
}
