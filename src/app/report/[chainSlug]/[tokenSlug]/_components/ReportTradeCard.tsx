"use client";

import { useId } from "react";
import Link from "next/link";
import { DexSwapper } from "@/components/swap/DexSwapper";
import { useSolanaWalletAddress } from "@/hooks/useSolanaWalletAddress";
import { useEthereumWalletAddress } from "@/hooks/useEthereumWalletAddress";
import { hrefForExchange } from "@/lib/appRoutes";
import type { SwapChain } from "@/lib/swapChain";
import { IcoExt } from "./reportPageUi";

/**
 * "Trade <SYM>" (design report.html .rail-trade): the RaptorX swap (Li.Fi) set to buy this token on
 * its chain, and "Full Exchange" to the Exchange page. One swap widget per page: Li.Fi's widget
 * events are a page-wide emitter, so this is the only DexSwapper here (the What's New popup's trade
 * card scrolls to it instead of mounting its own).
 */
export function ReportTradeCard({
  symbol,
  address,
  swapChain,
  userId,
  inline = false,
}: {
  symbol: string | null;
  address: string;
  swapChain: SwapChain | undefined;
  userId: string | null;
  /** Phones / tablets: inside the report, right under "In short" (design report.html inline script). */
  inline?: boolean;
}) {
  const titleId = useId();
  const { solanaAddress } = useSolanaWalletAddress();
  const { ethereumAddress } = useEthereumWalletAddress();
  const wallet = swapChain === "solana" ? solanaAddress : swapChain ? ethereumAddress : null;
  return (
    <section
      id="rp-trade"
      className={`rx-raised rp-card rp-trade${inline ? " rp-trade--inline" : ""}`}
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <div className="rp-trade__head">
        <h2 id={titleId}>Trade{symbol ? ` ${symbol}` : ""}</h2>
        <Link className="rp-trade__ex" href={hrefForExchange({ to: address, chain: swapChain })}>
          Full Exchange
          <IcoExt />
        </Link>
      </div>
      <DexSwapper
        currentUserId={userId ?? ""}
        toTokenAddress={address}
        forceChain={swapChain}
        walletAddress={wallet}
      />
    </section>
  );
}
