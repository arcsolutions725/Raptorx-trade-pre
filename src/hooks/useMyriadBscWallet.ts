"use client";

import { useCallback } from "react";
import type { providers } from "ethers";
import { useWallets, usePrivy } from "@privy-io/react-auth";
import { moveToChain, type Eip1193 } from "@/lib/wallet/evmChain";
import { MYRIAD_ORDER_BOOK_CHAIN_ID } from "@/lib/myriad/orderBookEip712";
import { myriadSessions, MyriadSignInError, type SignMessage } from "@/lib/myriad/session";
import type { MyriadSession } from "@/lib/myriad/auth";

export type MyriadBscReady =
  | { ok: true; address: string; provider: Eip1193 | null; sign: SignMessage }
  | { ok: false; error: string };

/**
 * The steps every Myriad action on BNB Chain starts with, inside the user's click:
 * the wallet AND the provider the signer uses on BNB Chain (lib/wallet/evmChain), and, for order-book actions,
 * the user's Myriad sign-in (one signature the first time on this device, silent after that).
 */
export function useMyriadBscWallet(ethersSigner: providers.JsonRpcSigner | null) {
  const { wallets } = useWallets();
  const { user } = usePrivy();

  const toBsc = useCallback(async (): Promise<MyriadBscReady> => {
    if (!ethersSigner) return { ok: false, error: "Log in and connect a wallet to trade." };
    const wallet =
      wallets.find((w) => w.address === user?.wallet?.address) ??
      wallets.find((w) => w.walletClientType === "privy");
    const moved = await moveToChain(MYRIAD_ORDER_BOOK_CHAIN_ID, {
      wallet,
      signer: ethersSigner,
      chainName: "BNB Smart Chain",
    });
    if (!moved.ok) return { ok: false, error: moved.error };
    const address = await ethersSigner.getAddress();
    return { ok: true, address, provider: moved.provider, sign: (m: string) => ethersSigner.signMessage(m) };
  }, [ethersSigner, wallets, user?.wallet?.address]);

  /**
   * Myriad session for `address`, signing in when needed. `{ session: null }` = Myriad's sign-in service failed:
   * the caller goes on with the legacy path (still accepted by Myriad) instead of blocking the trade.
   */
  const signIn = useCallback(
    async (address: string, sign: SignMessage): Promise<{ session: MyriadSession | null } | { error: string }> => {
      try {
        return { session: await myriadSessions().get(address, { sign }) };
      } catch (e) {
        if (e instanceof MyriadSignInError && e.userRejected) return { error: e.message };
        console.warn("[myriad] sign-in failed, using the legacy order path:", e instanceof Error ? e.message : e);
        return { session: null };
      }
    },
    [],
  );

  return { toBsc, signIn };
}
