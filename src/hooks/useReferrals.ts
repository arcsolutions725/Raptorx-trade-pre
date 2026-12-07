"use client";
/**
 * The signed-in user's referrals (Referrals page, the account popup's Referrals tab, the trade card's
 * Share on X link) and the "Edit code" action.
 *
 *   const { data } = useReferrals();             // ReferralsSummary
 *   const { mutateAsync } = useSetReferralCode(); // await mutateAsync("ALEX99")
 */
import { usePrivy } from "@privy-io/react-auth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReferralsSummary, UpdateReferralCodeResponse } from "@/lib/contracts/referrals";
import { tradingApi, TradingApiError } from "@/lib/trading/client";

export const REFERRALS_KEY = ["trading", "referrals"] as const;

export function useReferrals(opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<ReferralsSummary, TradingApiError>({
    queryKey: REFERRALS_KEY,
    queryFn: () => tradingApi.referrals(),
    enabled: ready && authenticated && (opts.enabled ?? true),
    staleTime: 60_000,
    retry: (count, err) => count < 1 && err.status >= 500,
  });
}

export function useSetReferralCode() {
  const qc = useQueryClient();
  return useMutation<UpdateReferralCodeResponse, TradingApiError, string>({
    mutationFn: (code) => tradingApi.setReferralCode(code),
    onSuccess: (res) => {
      qc.setQueryData<ReferralsSummary>(REFERRALS_KEY, (old) => (old ? { ...old, code: res.code, link: res.link } : old));
      void qc.invalidateQueries({ queryKey: REFERRALS_KEY });
    },
  });
}
