"use client";

import { PrivyProvider } from "@privy-io/react-auth";
import { toSolanaWalletConnectors } from "@privy-io/react-auth/solana";
import { addRpcUrlOverrideToChain } from "@privy-io/chains";
import { polygon, base } from "viem/chains";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { POLYGON_RPC_URL } from "@/constants/polymarket";
import { BASE_RPC_URL } from "@/constants/api";
import { ReactNode } from "react";
import { XLoginProvider } from "@/components/providers/XLoginProvider";
import { ORIGIN_CHAINS } from "@/lib/anyDeposit/chains";

/**
 * Networks the RaptorX wallet converts deposits from (src/lib/anyDeposit/chains.ts), besides Polygon and
 * BNB Chain, which are listed below already. Privy's embedded wallet only sends on listed networks.
 */
const DEPOSIT_CHAINS = ORIGIN_CHAINS.filter((c) => c.id !== polygon.id && c.id !== 56).map((c) =>
  addRpcUrlOverrideToChain(c.viem, c.rpcs[0]),
);

const SOLANA_RPC_URL =
  process.env.NEXT_PUBLIC_HELIUS_RPC_URL ||
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
  "https://api.mainnet-beta.solana.com";
const SOLANA_WS_URL = SOLANA_RPC_URL.replace(/^https:/, "wss:").replace(
  /^http:/,
  "ws:",
);

interface PrivyProviderWrapperProps {
  children: ReactNode;
}

export function PrivyProviderWrapper({ children }: PrivyProviderWrapperProps) {
  return (
    <PrivyProvider
      appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID || ""}
      config={{
        appearance: {
          theme: "dark",
          accentColor: "#676FFF",
          logo: "/images/home-logo.png",
          walletChainType: "ethereum-and-solana",
          walletList: [
            "wallet_connect",
            "detected_wallets",
            "metamask",
            "coinbase_wallet",
            "phantom",
            "solflare",
            "backpack",
            "okx_wallet",
          ],
        },
        // "twitter" = X. It must also be switched on in the Privy dashboard (Login methods → Socials → X).
        // No "wallet": the owner removed "Continue with a wallet" from the sign-in window (2026-12-14).
        // Linking an outside wallet to a signed-in account (linkWallet, walletList above) still works.
        loginMethods: ["email", "twitter"],
        fundingMethodConfig: {
          moonpay: {
            useSandbox: true,
          },
        },
        embeddedWallets: {
          showWalletUIs: true,
          ethereum: {
            createOnLogin: "users-without-wallets",
          },
          solana: {
            createOnLogin: "users-without-wallets",
          },
        },
        mfa: {
          noPromptOnMfaRequired: false,
        },
        externalWallets: { solana: { connectors: toSolanaWalletConnectors() } },
        solana: {
          rpcs: {
            "solana:mainnet": {
              rpc: createSolanaRpc(SOLANA_RPC_URL),
              rpcSubscriptions: createSolanaRpcSubscriptions(SOLANA_WS_URL),
              blockExplorerUrl: "https://explorer.solana.com",
            },
          },
        },
        defaultChain: polygon,
        supportedChains: [
          addRpcUrlOverrideToChain(polygon, POLYGON_RPC_URL as string),
          addRpcUrlOverrideToChain(base, BASE_RPC_URL as string),
          {
            id: 56,
            name: "BNB Smart Chain",
            network: "bsc",
            nativeCurrency: {
              name: "BNB",
              symbol: "BNB",
              decimals: 18,
            },
            rpcUrls: {
              default: {
                http: ["https://bsc-dataseed.binance.org"],
              },
              public: {
                http: ["https://bsc-dataseed.binance.org"],
              },
            },
            blockExplorers: {
              default: {
                name: "BscScan",
                url: "https://bscscan.com",
              },
            },
          },
          ...DEPOSIT_CHAINS,
        ],
      }}
    >
      <XLoginProvider>{children}</XLoginProvider>
    </PrivyProvider>
  );
}
