import type { ReactNode } from "react";
import WalletProvider from "@/providers/WalletProvider";
import TradingProvider from "@/providers/TradingProvder";

/** My orders and positions reads the Polymarket trading session (CLOB client, Safe) and the EVM
 *  signer, so the route mounts the same providers as Rex Predictions (app/rexmarkets/layout.tsx).
 *  They wrap the Header too, so its Deposit popup sees the same session. */
export default function OrdersLayout({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <TradingProvider>{children}</TradingProvider>
    </WalletProvider>
  );
}
