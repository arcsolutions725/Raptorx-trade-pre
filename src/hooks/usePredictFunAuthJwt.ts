"use client";

import { useCallback, useEffect, useState } from "react";
import type { providers } from "ethers";
import { authenticatePredictFun, type PredictFunAuthContext } from "@/lib/predictfun/predictFunClientAuth";
import { PREDICT_FUN_JWT_EVENT, readPredictFunJwt } from "@/lib/predictfun/jwtStorage";
import { readPredictFunPredictAccount } from "@/lib/predictfun/predictFunAccountStorage";
import { predictFunSmartAccountOrNull } from "@/lib/predictfun/predictFunKernel";
import type { PredictFunChainId } from "@/lib/predictfun/orderEip712";

/**
 * The saved Predict.fun JWT (24 h) for reads that need one (open orders), and `signIn` for a click.
 *
 * It never asks the wallet to sign by itself: it used to sign in as soon as a page or the orders popup opened, a
 * wallet prompt nobody asked for. Sign-in now happens inside the user's Buy / Sell / Cancel (or "Show open orders")
 * click, and every hook instance picks the new token up (PREDICT_FUN_JWT_EVENT).
 */
export function usePredictFunAuthJwt(
  signer: providers.JsonRpcSigner | null,
  walletAddress: string | undefined,
  enabled: boolean
) {
  const [jwt, setJwt] = useState<string | null>(null);
  const [tradingAddress, setTradingAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<PredictFunChainId>(56);
  const [apiBase, setApiBase] = useState("mainnet");
  const [configReady, setConfigReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/predictfun/config", { cache: "no-store" });
        const cfg = res.ok ? ((await res.json()) as { chainId?: number; base?: string }) : {};
        if (cancelled) return;
        setChainId((cfg.chainId === 97 ? 97 : 56) as PredictFunChainId);
        setApiBase(String(cfg.base ?? "mainnet"));
      } catch {
        /* mainnet defaults */
      } finally {
        if (!cancelled) setConfigReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !walletAddress || !configReady) {
      setJwt(null);
      setTradingAddress(null);
      return;
    }
    const read = () => {
      const smart = predictFunSmartAccountOrNull(walletAddress, readPredictFunPredictAccount(chainId, walletAddress));
      setJwt(readPredictFunJwt(chainId, smart ?? walletAddress, apiBase));
      setTradingAddress(smart ?? walletAddress);
    };
    read();
    window.addEventListener(PREDICT_FUN_JWT_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(PREDICT_FUN_JWT_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, [enabled, walletAddress, configReady, chainId, apiBase]);

  /** Saved token if still valid, else one wallet signature (free, no transaction). Call it from a click. */
  const signIn = useCallback(
    async (opts?: { force?: boolean }): Promise<PredictFunAuthContext> => {
      if (!signer) throw new Error("Your wallet is still loading. Try again in a moment.");
      setIsLoading(true);
      try {
        const auth = await authenticatePredictFun(signer, opts?.force ? { forceRefresh: true } : undefined);
        setJwt(auth.jwt);
        setTradingAddress(auth.tradingAddress);
        setChainId(auth.chainId);
        setApiBase(auth.apiBase);
        return auth;
      } finally {
        setIsLoading(false);
      }
    },
    [signer]
  );

  const refresh = useCallback(() => signIn({ force: true }), [signIn]);

  return {
    jwt,
    tradingAddress,
    chainId,
    apiBase,
    isLoading,
    signIn,
    refresh,
  };
}
