"use client";

import { useId } from "react";
import Link from "next/link";
import { BuySellPanel } from "@/components/trading/BuySellPanel";
import { QuickBuy } from "@/components/trading/QuickBuy";
import { hrefForExchange } from "@/lib/appRoutes";
import { IcoExt } from "./reportPageUi";

/**
 * "Trade <SYM>" (design report.html .rail-trade): the RaptorX swap set to buy this token on Base,
 * and "Full Exchange" to the Exchange page.
 */
export function ReportTradeCard({
  symbol,
  name,
  logo,
  address,
  inline = false,
  quickBuy = false,
}: {
  symbol: string | null;
  name?: string | null;
  logo?: string | null;
  address: string;
  /** Phones / tablets: inside the report, right under "In short" (design report.html inline script). */
  inline?: boolean;
  /** The 1-click buy amounts above the swap (the What's New page). */
  quickBuy?: boolean;
}) {
  const titleId = useId();
  return (
    <section
      id="rp-trade"
      className={`rx-raised rp-card rp-trade${inline ? " rp-trade--inline" : ""}`}
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <div className="rp-trade__head">
        <h2 id={titleId}>Trade{symbol ? ` ${symbol}` : ""}</h2>
        <Link className="rp-trade__ex" href={hrefForExchange({ to: address })}>
          Full Exchange
          <IcoExt />
        </Link>
      </div>
      {quickBuy && symbol ? <QuickBuy tokenAddress={address} symbol={symbol} /> : null}
      <BuySellPanel key={address} tokenAddress={address} symbol={symbol} name={name} logoUrl={logo} variant="card" />
    </section>
  );
}
