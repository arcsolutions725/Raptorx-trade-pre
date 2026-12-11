"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import { polygon } from "viem/chains";
import { useWallet } from "@/contexts/WalletContext";
import usePolymarketWallet, { fetchPolymarketWallet } from "@/hooks/usePolymarketWallet";
import useGeoblock, { type GeoblockStatus } from "@/hooks/useGeoblock";
import { moveToChain } from "@/lib/wallet/evmChain";
import { polymarketErrorMessage } from "@/lib/polymarket/errors";
import {
  clearCreds,
  ensureTradingApprovals,
  openPolymarketSession,
  type PolymarketSession,
  type SessionStep,
} from "@/lib/polymarket/session";
import type { PolymarketWalletKind } from "@/lib/polymarket/wallets";

export type { SessionStep } from "@/lib/polymarket/session";

interface TradingContextType {
  eoaAddress: `0x${string}` | undefined;
  /** The Polymarket wallet trades settle in (Deposit Wallet, or the Safe the user already has): cash, positions, deposits. */
  walletAddress: `0x${string}` | undefined;
  walletKind: PolymarketWalletKind | undefined;
  isWalletLoading: boolean;
  /** Set once a click opened the session (signed in, wallet deployed, approvals granted). */
  session: PolymarketSession | null;
  currentStep: SessionStep;
  sessionError: Error | null;
  /**
   * The session, opened first when needed: sign in (1 signature, skipped with keys stored on this device), deploy
   * the Deposit Wallet (gasless), grant missing approvals (1 signature, first time only). Throws an Error with
   * a plain message. `silent`: only open when no signature is needed, else resolve null.
   */
  ensureSession: (opts?: { silent?: boolean }) => Promise<PolymarketSession | null>;
  endSession: () => void;
  /** No new positions here (close-only regions and OFAC ones). */
  isGeoblocked: boolean;
  /** Nothing at all, not even selling (OFAC). */
  isFullyBlocked: boolean;
  isGeoblockLoading: boolean;
  geoblockStatus: GeoblockStatus | null;
}

export const TradingContext = createContext<TradingContextType | null>(null);

export function useTrading() {
  const ctx = useContext(TradingContext);
  if (!ctx) throw new Error("useTrading must be used within TradingProvider");
  return ctx;
}

export default function TradingProvider({ children }: { children: ReactNode }) {
  const { eoaAddress, walletClient, publicClient, ethersSigner } = useWallet();
  const { getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const queryClient = useQueryClient();
  const { walletAddress, walletKind, isLoading: isWalletLoading } = usePolymarketWallet(eoaAddress);
  const { isBlocked: isGeoblocked, isFullyBlocked, isLoading: isGeoblockLoading, geoblockStatus } = useGeoblock();

  const [session, setSession] = useState<PolymarketSession | null>(null);
  const [currentStep, setCurrentStep] = useState<SessionStep>("idle");
  const [sessionError, setSessionError] = useState<Error | null>(null);
  const sessionRef = useRef<PolymarketSession | null>(null);
  /** Approvals are checked once per session, in the first click that may sign (a silent open skips them). */
  const approvedRef = useRef(false);
  const inFlightRef = useRef<Promise<PolymarketSession | null> | null>(null);

  // another login or a logout: the old session must not sign for the new account
  useEffect(() => {
    sessionRef.current = null;
    approvedRef.current = false;
    inFlightRef.current = null;
    setSession(null);
    setCurrentStep("idle");
    setSessionError(null);
  }, [eoaAddress]);

  const latest = useRef({ eoaAddress, walletClient, publicClient, ethersSigner, wallets, isFullyBlocked, getAccessToken });
  latest.current = { eoaAddress, walletClient, publicClient, ethersSigner, wallets, isFullyBlocked, getAccessToken };

  const open = useCallback(
    async (silent: boolean): Promise<PolymarketSession | null> => {
      const { eoaAddress: eoa, walletClient: wc, publicClient: pc, ethersSigner: signer, wallets: ws, isFullyBlocked: blocked } = latest.current;
      if (!eoa || !wc || !pc) {
        if (silent) return null;
        throw new Error("Connect your wallet first.");
      }
      if (blocked) {
        if (silent) return null;
        throw new Error("Polymarket isn't available in your region.");
      }
      // signatures carry Polygon's chain id: move the wallet and the provider the app signs with (lib/wallet/evmChain)
      if (!silent) {
        const privyWallet = ws.find((w) => w.address.toLowerCase() === eoa.toLowerCase()) ?? null;
        const moved = await moveToChain(polygon.id, { wallet: privyWallet, signer, chainName: "Polygon" });
        if (!moved.ok) throw new Error(moved.error);
      }

      let s = sessionRef.current;
      if (!s) {
        const wallet = await fetchPolymarketWallet(queryClient, pc, eoa);
        s = await openPolymarketSession({
          walletClient: wc,
          signer: eoa,
          wallet,
          getAccessToken: () => latest.current.getAccessToken(),
          silent,
          // a silent open (My orders loading open orders) must not turn the ticket's button to "Setting up…"
          onStep: silent ? undefined : setCurrentStep,
        });
        if (!s) return null;
        if (latest.current.eoaAddress !== eoa) return null; // logged out meanwhile
        sessionRef.current = s;
        setSession(s);
      }
      if (!silent && !approvedRef.current) {
        await ensureTradingApprovals(s, pc, setCurrentStep);
        approvedRef.current = true;
      }
      setCurrentStep("ready");
      return s;
    },
    [queryClient],
  );

  const ensureSession = useCallback(
    async (opts?: { silent?: boolean }): Promise<PolymarketSession | null> => {
      const silent = !!opts?.silent;
      if (sessionRef.current && (silent || approvedRef.current)) {
        if (!silent) await open(false); // just moves the wallet to Polygon
        return sessionRef.current;
      }
      // one setup at a time (a double click, or Sell and Cancel together)
      while (inFlightRef.current) {
        await inFlightRef.current.catch(() => null);
        if (sessionRef.current && (silent || approvedRef.current)) return sessionRef.current;
      }
      setSessionError(null);
      const p = open(silent);
      inFlightRef.current = p;
      try {
        return await p;
      } catch (e) {
        const err = new Error(polymarketErrorMessage(e, "Couldn't set up Polymarket trading. Try again."));
        console.error("[polymarket] session:", e);
        setSessionError(err);
        setCurrentStep(sessionRef.current ? "ready" : "idle");
        throw err;
      } finally {
        if (inFlightRef.current === p) inFlightRef.current = null;
      }
    },
    [open],
  );

  const endSession = useCallback(() => {
    if (eoaAddress) clearCreds(eoaAddress);
    sessionRef.current = null;
    approvedRef.current = false;
    setSession(null);
    setCurrentStep("idle");
    setSessionError(null);
  }, [eoaAddress]);

  return (
    <TradingContext.Provider
      value={{
        eoaAddress,
        walletAddress,
        walletKind,
        isWalletLoading,
        session,
        currentStep,
        sessionError,
        ensureSession,
        endSession,
        isGeoblocked,
        isFullyBlocked,
        isGeoblockLoading,
        geoblockStatus,
      }}
    >
      {children}
    </TradingContext.Provider>
  );
}
