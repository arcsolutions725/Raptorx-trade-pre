"use client";

import { useEffect, useState } from "react";
import { providers } from "ethers";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import { useWallet } from "@/contexts/WalletContext";

/**
 * The user's EVM wallet and an ethers signer for Predict.fun (BNB Chain): the app's WalletProvider signer, or one
 * made straight from the Privy wallet while WalletProvider is still starting. Shared by the trade ticket and the
 * market page's open orders.
 */
export function usePredictFunSigner() {
  const { authenticated, ready: privyReady, user: privyUser } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { ethersSigner } = useWallet();
  const [fallbackSigner, setFallbackSigner] = useState<providers.JsonRpcSigner | null>(null);

  // Privy 3's `user.wallet` is the first verified wallet, which can be a Solana one: only an Ethereum address here
  const privyEvmAddress =
    authenticated && privyUser?.wallet?.address && privyUser.wallet.chainType !== "solana"
      ? (privyUser.wallet.address as `0x${string}`)
      : undefined;

  // Prefer the wallet matching Privy's EVM address; otherwise fall back to the first EVM wallet once loaded.
  const wallet =
    (privyEvmAddress
      ? wallets.find((w) => (w.address ?? "").toLowerCase() === privyEvmAddress.toLowerCase())
      : null) ??
    (walletsReady && wallets.length > 0 ? wallets[0] : null);

  const eoaAddress = privyEvmAddress ?? (wallet?.address as `0x${string}` | undefined);

  useEffect(() => {
    let cancelled = false;
    async function initFallback() {
      if (!wallet || !authenticated || !walletsReady || ethersSigner) {
        if (!cancelled) setFallbackSigner(null);
        return;
      }
      try {
        const provider = await wallet.getEthereumProvider();
        const ethersProvider = new providers.Web3Provider(provider as providers.ExternalProvider, "any");
        const signer = ethersProvider.getSigner();
        await signer.getAddress();
        if (!cancelled) setFallbackSigner(signer);
      } catch {
        if (!cancelled) setFallbackSigner(null);
      }
    }
    void initFallback();
    return () => {
      cancelled = true;
    };
  }, [wallet, authenticated, walletsReady, ethersSigner]);

  return {
    authenticated,
    privyReady,
    walletsReady,
    wallet,
    eoaAddress,
    signer: ethersSigner ?? fallbackSigner,
  };
}
