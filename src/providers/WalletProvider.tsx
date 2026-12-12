"use client";

import { useState, useEffect, ReactNode } from "react";
import {
  createWalletClient,
  createPublicClient,
  custom,
  fallback,
  http,
  type WalletClient,
} from "viem";
import { providers } from "ethers";
import { useWallets, usePrivy } from "@privy-io/react-auth";
import { POLYGON_RPC_FALLBACK_URLS, POLYGON_RPC_URL } from "@/constants/api";
import { polygon, base } from "viem/chains";
import { WalletContext } from "@/contexts/WalletContext";

/** Base chain id – when user is on Base (e.g. Limitless withdraw), do not force Polygon */
const BASE_CHAIN_ID = base.id;

/** BSC — Myriad order book; do not auto-switch back to Polygon while user trades there */
const MYRIAD_BSC_CHAIN_ID = 56;

const publicClient = createPublicClient({
  chain: polygon,
  // the configured RPC first, then public ones (one dead RPC used to stop every Polymarket read)
  transport: fallback([...new Set([POLYGON_RPC_URL, ...POLYGON_RPC_FALLBACK_URLS])].map((url) => http(url))),
});

export default function WalletProvider({
  children,
  autoSwitchChain = true,
}: {
  children: ReactNode;
  /**
   * Move the wallet to Polygon on load (the market pages). Off for the header popups on other pages
   * (TradingPopupProviders): every action there moves the wallet to its own chain (lib/wallet/evmChain).
   */
  autoSwitchChain?: boolean;
}) {
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const [ethersSigner, setEthersSigner] =
    useState<providers.JsonRpcSigner | null>(null);

  const { wallets, ready } = useWallets();
  const { authenticated, user } = usePrivy();

  // Privy 3's `user.wallet` is the first verified wallet and can be a Solana one: then the in-app Ethereum wallet
  const wallet =
    wallets.find((w) => w.address === user?.wallet?.address) ??
    wallets.find((w) => w.walletClientType === "privy");
  const eoaAddress =
    authenticated && wallet ? (wallet.address as `0x${string}`) : undefined;

  useEffect(() => {
    async function init() {
      if (!wallet || !ready) {
        setWalletClient(null);
        setEthersSigner(null);
        return;
      }

      try {
        const provider = await wallet.getEthereumProvider();

        const client = createWalletClient({
          account: eoaAddress!,
          chain: polygon,
          transport: custom(provider),
        });

        setWalletClient(client);

        // "any" = follow the wallet’s active chain (BSC for Myriad, Base, Polygon).
        // Without this, gas estimation / simulation can stay on the wrong chain after switchChain.
        const ethersProvider = new providers.Web3Provider(
          provider as providers.ExternalProvider,
          "any"
        );
        setEthersSigner(ethersProvider.getSigner());
      } catch (err) {
        console.error("Failed to initialize wallet client:", err);
        setWalletClient(null);
        setEthersSigner(null);
      }
    }

    init();
  }, [wallet, ready, eoaAddress]);

  useEffect(() => {
    async function ensurePolygonChain() {
      if (!autoSwitchChain || !wallet || !ready || !authenticated) return;

      try {
        const chainId = wallet.chainId;
        const isPolygon = chainId === `eip155:${polygon.id}` || chainId === String(polygon.id);
        const isBase = chainId === `eip155:${BASE_CHAIN_ID}` || chainId === String(BASE_CHAIN_ID);
        const isBsc =
          chainId === `eip155:${MYRIAD_BSC_CHAIN_ID}` || chainId === String(MYRIAD_BSC_CHAIN_ID);
        // Do not switch away from Base (e.g. user is doing Limitless withdraw on Base)
        if (isBase) return;
        if (isBsc) return;
        if (!isPolygon) {
          await wallet.switchChain(polygon.id);
        }
      } catch (err) {
        console.error("Failed to switch chain:", err);
      }
    }
    ensurePolygonChain();
  }, [autoSwitchChain, wallet, ready, authenticated]);

  return (
    <WalletContext.Provider
      value={{
        eoaAddress,
        walletClient,
        publicClient,
        ethersSigner,
        isReady: ready && authenticated && !!walletClient,
        authenticated,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}
