"use client";

import { useContext, type ReactNode } from "react";
import WalletProvider from "@/providers/WalletProvider";
import TradingProvider, { TradingContext } from "@/providers/TradingProvder";

/**
 * The header's Deposit and My orders popups read the EVM wallet and the Polymarket session from WalletProvider +
 * TradingProvider. Only the market pages (/rexmarkets, /portfolio/orders) mount those, so opened from the
 * screener, exchange, portfolio, Claw or report pages, the Polymarket, Myriad, Predict.fun and Limitless tabs saw
 * no wallet ("Please connect your wallet…"). Elsewhere the popups get their own while one is open, without the
 * market pages' switch to Polygon (each action moves the wallet to its own chain).
 */
export default function TradingPopupProviders({ active, children }: { active: boolean; children: ReactNode }) {
  const onMarketPage = useContext(TradingContext) !== null;
  if (onMarketPage || !active) return <>{children}</>;
  return (
    <WalletProvider autoSwitchChain={false}>
      <TradingProvider>{children}</TradingProvider>
    </WalletProvider>
  );
}
