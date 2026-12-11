"use client";

import { useEffect, useMemo, useState } from "react";
import { Select, type SelectOption } from "@/components/ui/Select";
import { formatShares } from "@/utils/format";
import { formatPrice } from "@/utils/polymarketTrading";
import { useSolanaWalletAddress } from "@/hooks/useSolanaWalletAddress";
import { useDflowPositions } from "@/hooks/useDflowPositions";
import { useKalshiWebUrl } from "@/hooks/useKalshiWebUrl";
import { KALSHI_BUYS_OPEN, KALSHI_TRADE_ON_KALSHI_TEXT } from "@/lib/kalshi/tradingStatus";
import { IconExternal, TicketHead, YesNoPair } from "../../../shared/marketUi";
import BuySellWidget, { type BuySellWidgetProps } from "../BuySellWidget/BuySellWidget";

type KalshiTicketProps = BuySellWidgetProps & {
  eventTicker?: string | null;
  seriesTicker?: string | null;
};

/**
 * The Kalshi market page's trade ticket. While Kalshi buys are closed upstream (lib/kalshi/tradingStatus), it
 * is a "Trade on Kalshi" link to the event on kalshi.com, with the live Yes / No prices and the outcome picker.
 * Someone still holding Kalshi tokens bought through RaptorX can open the old ticket to sell them.
 */
export default function KalshiTicket({ eventTicker, seriesTicker, ...ticket }: KalshiTicketProps) {
  const kalshiUrl = useKalshiWebUrl(KALSHI_BUYS_OPEN ? null : seriesTicker, eventTicker);
  const [sellHere, setSellHere] = useState<{ outcome?: "Yes" | "No" } | null>(null);

  if (KALSHI_BUYS_OPEN) return <BuySellWidget {...ticket} />;
  if (sellHere)
    return (
      <BuySellWidget
        {...ticket}
        initialSide="sell"
        initialOutcome={sellHere.outcome ?? ticket.initialOutcome}
        kalshiUrl={kalshiUrl}
      />
    );
  return <TradeOnKalshi {...ticket} kalshiUrl={kalshiUrl} onSellHere={(outcome) => setSellHere({ outcome })} />;
}

function TradeOnKalshi({
  kalshiUrl,
  onSellHere,
  symbolImageUrl,
  marketTitle,
  currentYesPrice,
  currentNoPrice,
  marketsForOrderBook = [],
  selectedMarketIndex = 0,
  onMarketIndexChange,
  initialOutcome,
}: BuySellWidgetProps & {
  kalshiUrl: string | null;
  onSellHere: (outcome?: "Yes" | "No") => void;
}) {
  const [outcome, setOutcome] = useState<"Yes" | "No" | null>(initialOutcome ?? null);
  useEffect(() => {
    if (initialOutcome) setOutcome(initialOutcome);
  }, [initialOutcome]);

  const options: SelectOption[] = useMemo(
    () => marketsForOrderBook.map((m, i) => ({ value: String(i), label: m.marketTitle })),
    [marketsForOrderBook],
  );

  // Kalshi tokens this wallet bought through RaptorX in this event's open markets: kalshi.com can't sell them
  const { solanaAddress } = useSolanaWalletAddress();
  const { data: dflowData } = useDflowPositions(solanaAddress);
  const held = useMemo(() => {
    const tickers = new Map(marketsForOrderBook.map((m, i) => [m.ticker, i]));
    let shares = 0;
    let first: { index: number; outcome?: "Yes" | "No" } | null = null;
    for (const p of dflowData?.positions ?? []) {
      const index = p.market?.ticker ? tickers.get(p.market.ticker) : undefined;
      if (index === undefined || !(p.balance > 0)) continue;
      shares += p.balance;
      const side = p.position === "YES" ? "Yes" : p.position === "NO" ? "No" : undefined;
      if (!first || index === selectedMarketIndex) first = { index, outcome: side };
    }
    return first ? { shares, ...first } : null;
  }, [dflowData?.positions, marketsForOrderBook, selectedMarketIndex]);

  return (
    <div className="mk-ticket">
      <TicketHead imageUrl={symbolImageUrl} title={marketTitle || "Market"} sub="Trades on Kalshi" />

      {options.length > 1 && (
        <div className="mk-ticket__row">
          <Select
            value={String(selectedMarketIndex)}
            onChange={(value) => {
              const i = parseInt(value, 10);
              if (!isNaN(i) && i >= 0 && i < options.length) onMarketIndexChange?.(i);
            }}
            options={options}
            placeholder="Market"
            className="mk-select"
            searchable
            searchPlaceholder="Search options..."
          />
        </div>
      )}

      <YesNoPair
        selected={outcome}
        yesPrice={formatPrice(currentYesPrice)}
        noPrice={formatPrice(currentNoPrice)}
        onSelect={setOutcome}
      />

      <p className="rx-small m-0">{KALSHI_TRADE_ON_KALSHI_TEXT}</p>

      {held && (
        <div className="mk-kyc" role="note">
          <p>
            You hold {formatShares(held.shares)} shares here, bought on RaptorX. Kalshi&apos;s website can&apos;t
            sell them, so sell them here.
          </p>
          <button
            type="button"
            className="rx-btn rx-btn--secondary rx-btn--s"
            onClick={() => {
              if (held.index !== selectedMarketIndex) onMarketIndexChange?.(held.index);
              onSellHere(held.outcome);
            }}
          >
            Sell on RaptorX
          </button>
        </div>
      )}

      {kalshiUrl ? (
        <a
          href={kalshiUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="rx-btn rx-btn--primary rx-btn--l rx-btn--block mk-ticket__cta"
        >
          Trade on Kalshi
          <IconExternal size={16} />
        </a>
      ) : (
        <button type="button" disabled className="rx-btn rx-btn--primary rx-btn--l rx-btn--block mk-ticket__cta">
          Trade on Kalshi
        </button>
      )}
    </div>
  );
}
