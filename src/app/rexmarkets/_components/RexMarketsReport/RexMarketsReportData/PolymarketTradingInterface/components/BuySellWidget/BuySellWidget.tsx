"use client";

import { useState, useMemo, useCallback, useEffect, useId } from "react";
import { formatShares, formatCurrency } from "@/utils/format";
import { convertCentsToPrice } from "@/utils/order";
import {
  isValidDecimalInput,
  isValidCentsInput,
  isValidSize,
  isValidPriceCents,
  MIN_ORDER_SIZE,
} from "@/utils/validation";
import { Select, SelectOption } from "@/components/ui/Select";
import {
  AmountField,
  PriceWell,
  RegionBlockedNotice,
  SideSeg,
  TicketHead,
  YesNoPair,
} from "../../../shared/marketUi";
import { useTrading } from "@/providers/TradingProvder";
import { usePolymarketOrders, type PolymarketOrderInput } from "@/hooks/usePolymarketTrading";
import usePolygonBalances from "@/hooks/usePolygonBalances";
import { showTradeCard } from "@/lib/tradeCard";
import useUserPositions from "@/hooks/useUserPosition";
import type { MarketOutcome } from "@/hooks/useMarketDetails";
import { formatPrice } from "@/utils/polymarketTrading";
import { usePrivy } from "@privy-io/react-auth";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import LoginModal from "@/components/ui/modal/LoginModal";
import {
  showSuccessNotification,
  showErrorNotification,
} from "@/components/ui/notification";

type BuySellWidgetProps = {
  currentYesPrice: number;
  currentNoPrice: number;
  onBuyClick: (outcome: "Yes" | "No") => void;
  onSellClick: (outcome: "Yes" | "No") => void;
  symbolImageUrl?: string;
  marketTitle?: string;
  availableMarkets?: Array<{
    condition_id?: string;
    ticker?: string;
    groupItemTitle?: string;
    subtitle?: string;
    clob_token_id?: string;
    clob_no_token_id?: string;
    yes_price?: number;
    no_price?: number;
  }>;
  marketsForOrderBook?: Array<{
    clobTokenId: string;
    clobNoTokenId: string | null;
    marketTitle: string;
    ticker?: string;
    conditionId: string;
    yesPrice: number;
    noPrice: number;
    volume: number;
  }>;
  selectedMarketIndex?: number;
  onMarketIndexChange?: (index: number) => void;
  initialOutcome?: "Yes" | "No";
};

export default function BuySellWidget({
  currentYesPrice,
  currentNoPrice,
  onBuyClick,
  onSellClick,
  symbolImageUrl,
  marketTitle,
  availableMarkets = [],
  marketsForOrderBook = [],
  selectedMarketIndex = 0,
  onMarketIndexChange,
  initialOutcome,
}: BuySellWidgetProps) {
  const [activeTab, setActiveTab] = useState<"buy" | "sell">("buy");
  const [selectedOutcome, setSelectedOutcome] = useState<"Yes" | "No" | null>(
    initialOutcome || null
  );
  const [size, setSize] = useState(""); // Size in shares (for sell) or amount in dollars (for buy)
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [limitPrice, setLimitPrice] = useState(""); // Limit price in cents (1-99)
  const [showLoginModal, setShowLoginModal] = useState(false);

  // Authentication hooks
  const { authenticated: privyAuthenticated } = usePrivy();
  const { isAuthenticated: phantomAuthenticated } = usePhantomConnect();
  const authenticated = privyAuthenticated || phantomAuthenticated;

  // Trading hooks. The Polymarket wallet's cash and positions read without a session; the first order
  // opens it (sign-in, wallet deploy, approvals) in the same click.
  const {
    eoaAddress,
    walletAddress,
    currentStep,
    isGeoblocked,
    isFullyBlocked,
    geoblockStatus,
  } = useTrading();

  const { placeOrder, isSubmitting } = usePolymarketOrders();
  const isSettingUp = currentStep === "signing-in" || currentStep === "approvals";
  /** Buying opens positions (blocked in close-only regions too); selling only closes them. */
  const regionBlocksSide = activeTab === "buy" ? isGeoblocked : isFullyBlocked;
  const hasWallet = authenticated && !!walletAddress;

  const { usdcBalance, formattedUsdcBalance } = usePolygonBalances(walletAddress);

  // Get user positions to show available shares for selling
  const { data: userPositions } = useUserPositions(walletAddress);

  // Set initial outcome when prop changes
  useEffect(() => {
    if (initialOutcome) {
      setSelectedOutcome(initialOutcome);
    }
  }, [initialOutcome]);

  // Get selected market from marketsForOrderBook based on selectedMarketIndex
  const selectedMarketFromOrderBook = useMemo(() => {
    if (
      marketsForOrderBook.length > 0 &&
      selectedMarketIndex >= 0 &&
      selectedMarketIndex < marketsForOrderBook.length
    ) {
      return marketsForOrderBook[selectedMarketIndex];
    }
    return null;
  }, [marketsForOrderBook, selectedMarketIndex]);

  // Get selected market data - prioritize marketsForOrderBook, fallback to availableMarkets
  const selectedMarketData = useMemo(() => {
    // If we have a selected market from order book, find it in availableMarkets
    if (selectedMarketFromOrderBook) {
      return availableMarkets.find(
        (market) =>
          market.condition_id === selectedMarketFromOrderBook.conditionId ||
          market.ticker === selectedMarketFromOrderBook.ticker ||
          market.clob_token_id === selectedMarketFromOrderBook.clobTokenId
      );
    }
    // Fallback to first available market
    if (availableMarkets.length > 0) {
      return availableMarkets[0];
    }
    return undefined;
  }, [selectedMarketFromOrderBook, availableMarkets]);

  // Get token ID for selected outcome
  const getTokenId = useCallback(
    (outcome: "Yes" | "No"): string | null => {
      if (!selectedMarketData) {
        // Fallback to first market if no selection
        const fallbackMarket = availableMarkets[0];
        if (!fallbackMarket) return null;

        // For Yes, use clob_token_id (Yes token ID)
        // For No, use clob_no_token_id (No token ID)
        if (outcome === "Yes") {
          return (
            fallbackMarket.clob_token_id ||
            fallbackMarket.condition_id ||
            fallbackMarket.ticker ||
            null
          );
        } else {
          return fallbackMarket.clob_no_token_id || null;
        }
      }

      // For Yes outcome, use clob_token_id (Yes token ID)
      // For No outcome, use clob_no_token_id (No token ID)
      if (outcome === "Yes") {
        return (
          selectedMarketData.clob_token_id ||
          selectedMarketData.condition_id ||
          selectedMarketData.ticker ||
          null
        );
      } else {
        return selectedMarketData.clob_no_token_id || null;
      }
    },
    [selectedMarketData, availableMarkets]
  );

  // Calculate available shares for Yes outcome
  const availableSharesYes = useMemo(() => {
    if (!userPositions || userPositions.length === 0) {
      return 0;
    }

    const tokenId = getTokenId("Yes");
    if (!tokenId) return 0;

    const position = userPositions.find((pos) => pos.asset === tokenId);
    return position ? position.size : 0;
  }, [userPositions, getTokenId]);

  // Calculate available shares for No outcome
  const availableSharesNo = useMemo(() => {
    if (!userPositions || userPositions.length === 0) {
      return 0;
    }

    const tokenId = getTokenId("No");
    if (!tokenId) return 0;

    const position = userPositions.find((pos) => pos.asset === tokenId);
    return position ? position.size : 0;
  }, [userPositions, getTokenId]);

  // Calculate available shares for the selected outcome (or total if none selected)
  const availableShares = useMemo(() => {
    if (selectedOutcome) {
      return selectedOutcome === "Yes" ? availableSharesYes : availableSharesNo;
    }
    // If no outcome selected, return total of both
    return availableSharesYes + availableSharesNo;
  }, [selectedOutcome, availableSharesYes, availableSharesNo]);

  // Get user's position for profit/loss calculation
  const userPosition = useMemo(() => {
    if (!selectedOutcome || !userPositions || userPositions.length === 0) {
      return null;
    }

    const tokenId = getTokenId(selectedOutcome);
    if (!tokenId) return null;

    return userPositions.find((pos) => pos.asset === tokenId) || null;
  }, [selectedOutcome, userPositions, getTokenId]);

  // Calculate profit/loss if user sells now
  const profitLoss = useMemo(() => {
    if (!userPosition || !selectedOutcome) return null;

    const currentPrice =
      selectedOutcome === "Yes" ? currentYesPrice : currentNoPrice;
    
    // Profit/Loss = (currentPrice - avgPrice) * shares
    // Or use cashPnl from position if available
    if (userPosition.cashPnl !== undefined) {
      return userPosition.cashPnl;
    }
    
    // Calculate manually: (current price - avg price) * shares
    const pnl = (currentPrice - userPosition.avgPrice) * userPosition.size;
    return pnl;
  }, [userPosition, selectedOutcome, currentYesPrice, currentNoPrice]);

  // Prepare market options for Select component - use marketsForOrderBook if available
  const marketOptions: SelectOption[] = useMemo(() => {
    if (marketsForOrderBook.length > 0) {
      // Map marketsForOrderBook to options with index as value
      return marketsForOrderBook.map((market, index) => ({
        value: index.toString(),
        label: market.marketTitle,
      }));
    }

    // Fallback to availableMarkets
    return [
      { value: "all", label: "Market" },
      ...availableMarkets.map((market) => ({
        value: market.condition_id || market.ticker || "",
        label:
          market.groupItemTitle || market.subtitle || market.ticker || "Market",
      })),
    ];
  }, [marketsForOrderBook, availableMarkets]);

  // Get current selected market value for the dropdown
  const selectedMarketValue = useMemo(() => {
    if (marketsForOrderBook.length > 0) {
      return selectedMarketIndex.toString();
    }
    // Fallback: find the current market in availableMarkets
    if (selectedMarketFromOrderBook) {
      const found = availableMarkets.find(
        (market) =>
          market.condition_id === selectedMarketFromOrderBook.conditionId ||
          market.ticker === selectedMarketFromOrderBook.ticker
      );
      return found?.condition_id || found?.ticker || "all";
    }
    return "all";
  }, [
    marketsForOrderBook,
    selectedMarketIndex,
    selectedMarketFromOrderBook,
    availableMarkets,
  ]);

  // Handle market selection change
  const handleMarketChange = (value: string) => {
    if (marketsForOrderBook.length > 0 && onMarketIndexChange) {
      // If using marketsForOrderBook, value is the index as string
      const index = parseInt(value, 10);
      if (!isNaN(index) && index >= 0 && index < marketsForOrderBook.length) {
        onMarketIndexChange(index);
      }
    }
  };

  const handleOutcomeSelect = (outcome: "Yes" | "No") => {
    setSelectedOutcome(outcome);
  };

  const handleSizeChange = (value: string) => {
    if (isValidDecimalInput(value)) {
      setSize(value);
    }
  };

  const handleLimitPriceChange = (value: string) => {
    if (isValidCentsInput(value)) {
      setLimitPrice(value);
    }
  };

  // 25%, 50%, 75%, Max: for buy use % of USDC balance ($), for sell use % of available shares
  const handlePercentClick = useCallback(
    (percent: 25 | 50 | 75 | 100) => {
      const pct = percent / 100;
      if (activeTab === "buy") {
        const walletDollars = usdcBalance ?? 0;
        const amount = Math.max(0, pct * walletDollars);
        setSize(amount.toFixed(2));
      } else {
        const maxShares = availableShares;
        const shares = Math.max(0, pct * maxShares);
        setSize(shares >= 0 ? String(Math.round(shares * 100) / 100) : "0");
      }
    },
    [activeTab, usdcBalance, availableShares],
  );

  const handleTrade = useCallback(async () => {
    // Check authentication first - show LoginModal (Privy option)
    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    if (!eoaAddress) {
      showErrorNotification("Error", "Please connect your wallet first");
      return;
    }
    if (!selectedOutcome) {
      showErrorNotification("Error", "Please select an outcome");
      return;
    }
    if (regionBlocksSide) {
      showErrorNotification(
        "Not available in your region",
        activeTab === "buy"
          ? "Polymarket only lets you close positions where you are, not open new ones."
          : "Polymarket isn't available in your region.",
      );
      return;
    }

    const inputValue = parseFloat(size) || 0;
    const marketPrice = selectedOutcome === "Yes" ? currentYesPrice : currentNoPrice;
    const limitCents = parseInt(limitPrice);
    if (orderType === "limit" && !isValidPriceCents(limitCents)) {
      showErrorNotification("Error", "Price must be between 1 and 99 (0.01 to 0.99)");
      return;
    }
    const effectivePrice = orderType === "limit" ? convertCentsToPrice(limitCents) : marketPrice;
    if (!(effectivePrice > 0)) {
      showErrorNotification("Error", "Invalid price. Please try again.");
      return;
    }

    // Buy: dollars in the box (shares = dollars / price). Sell: shares.
    const shares = activeTab === "buy" ? inputValue / effectivePrice : inputValue;
    if (!isValidSize(shares)) {
      showErrorNotification(
        "Error",
        activeTab === "buy"
          ? `Amount must result in shares greater than ${MIN_ORDER_SIZE}`
          : `Size must be greater than ${MIN_ORDER_SIZE}`,
      );
      return;
    }
    if (activeTab === "sell" && shares > availableShares + 1e-9) {
      showErrorNotification("Insufficient shares", `Available: ${formatShares(availableShares)}`);
      return;
    }
    if (activeTab === "buy" && usdcBalance < inputValue) {
      showErrorNotification("Not enough cash", `Available: $${formattedUsdcBalance}`);
      return;
    }

    const tokenId = getTokenId(selectedOutcome);
    if (!tokenId) {
      showErrorNotification(
        "Error",
        selectedOutcome === "No" && !selectedMarketData?.clob_no_token_id
          ? "No token ID not available for this market. Please try selecting a different market or outcome."
          : "Could not determine token ID for selected market",
      );
      return;
    }

    const side = activeTab === "buy" ? "BUY" : "SELL";
    const order: PolymarketOrderInput =
      orderType === "market"
        ? side === "BUY"
          ? { assetId: tokenId, side, type: "market", usd: inputValue }
          : { assetId: tokenId, side, type: "market", shares }
        : { assetId: tokenId, side, type: "limit", price: effectivePrice, shares };

    try {
      // opens the Polymarket session first when needed (sign-in, wallet, approvals), then places the order
      const result = await placeOrder(order);
      setSize("");
      setLimitPrice("");

      const filled = result.status === "matched" && result.filledUsd > 0;
      // the trade card (designer PR #7): what filled now, else what was placed
      showTradeCard({
        side: activeTab,
        usd: filled ? result.filledUsd : activeTab === "buy" ? inputValue : shares * effectivePrice,
        market: selectedMarketFromOrderBook?.marketTitle || marketTitle || "Polymarket market",
        outcome: selectedOutcome,
        venue: "polymarket",
        filled,
      });
      if (!filled) {
        showSuccessNotification(
          result.status === "live" ? "Order placed" : "Order submitted",
          result.status === "live"
            ? "It waits on the order book until it fills or you cancel it in My orders."
            : "Polymarket is matching it now. Check My orders in a moment.",
        );
      }

      if (activeTab === "buy") onBuyClick(selectedOutcome);
      else onSellClick(selectedOutcome);
    } catch (err) {
      showErrorNotification("Order failed", err instanceof Error ? err.message : "Failed to submit order");
    }
  }, [
    authenticated,
    eoaAddress,
    selectedOutcome,
    regionBlocksSide,
    activeTab,
    size,
    currentYesPrice,
    currentNoPrice,
    limitPrice,
    orderType,
    availableShares,
    usdcBalance,
    formattedUsdcBalance,
    getTokenId,
    selectedMarketData,
    placeOrder,
    selectedMarketFromOrderBook,
    marketTitle,
    onBuyClick,
    onSellClick,
  ]);

  // Calculate sizeNum based on tab - for buy it's calculated from amount, for sell it's direct
  const inputValue = parseFloat(size) || 0;
  const currentPriceForCalc =
    selectedOutcome === "Yes" ? currentYesPrice : currentNoPrice;
  let effectivePriceForCalc: number;

  if (orderType === "limit" && limitPrice) {
    const limitPriceNum = parseInt(limitPrice);
    if (!isNaN(limitPriceNum) && limitPriceNum > 0) {
      effectivePriceForCalc = convertCentsToPrice(limitPriceNum);
    } else {
      effectivePriceForCalc = currentPriceForCalc;
    }
  } else {
    effectivePriceForCalc = currentPriceForCalc;
  }

  const sizeNum =
    activeTab === "buy" && effectivePriceForCalc > 0
      ? inputValue / effectivePriceForCalc
      : inputValue;

  // Signed out: the button opens the login (only disabled while busy). Signed in: the order must be complete;
  // the click opens the Polymarket session itself when needed, then places the order.
  const isTradeDisabled = !authenticated
    ? isSubmitting
    : !selectedOutcome ||
      !isValidSize(sizeNum) ||
      (orderType === "limit" &&
        (!limitPrice || !isValidPriceCents(parseInt(limitPrice)))) ||
      isSubmitting ||
      regionBlocksSide;

  // Get the reason why the trade button is disabled
  const getDisableReason = (): string | null => {
    // Don't show reason during active loading states
    if (isSubmitting) return null;

    if (authenticated && regionBlocksSide) {
      return activeTab === "buy" ? "Buying not available in your region" : "Trading not available in your region";
    }

    if (authenticated) {
      if (!selectedOutcome) {
        return "Select Yes or No";
      }
      if (!isValidSize(sizeNum)) {
        return `Size must be greater than ${MIN_ORDER_SIZE}`;
      }
      if (orderType === "limit") {
        if (!limitPrice) {
          return "Enter limit price";
        }
        if (!isValidPriceCents(parseInt(limitPrice))) {
          return "Price must be between 1-99¢";
        }
      }
    }

    return null;
  };

  const disableReason = getDisableReason();
  const fieldUid = useId().replace(/:/g, "");
  const amountId = `pm-amount-${fieldUid}`;
  const limitId = `pm-limit-${fieldUid}`;

  return (
    <div className="mk-ticket">
      {/* Mini market head */}
      <TicketHead imageUrl={symbolImageUrl} title={marketTitle || "Market"} sub="No change" />

      {/* Buy / Sell and the outcome picker */}
      <div className="mk-ticket__row">
        <SideSeg
          value={activeTab}
          onChange={(side) => {
            setActiveTab(side);
            setSelectedOutcome(null);
          }}
        />
        <Select
          value={selectedMarketValue}
          onChange={handleMarketChange}
          options={marketOptions}
          placeholder="Market"
          className="mk-select"
          searchable
          searchPlaceholder="Search options..."
        />
      </div>

      {/* Yes / No */}
      <YesNoPair
        selected={selectedOutcome}
        yesPrice={formatPrice(currentYesPrice)}
        noPrice={formatPrice(currentNoPrice)}
        onSelect={handleOutcomeSelect}
      />

      {/* Order type */}
      <div className="mk-otype">
        <span className="rx-label">Order type</span>
        <div className="rx-seg" role="group" aria-label="Order type">
          <button
            type="button"
            onClick={() => setOrderType("market")}
            className={`rx-seg__item${orderType === "market" ? " is-active" : ""}`}
            aria-pressed={orderType === "market"}
          >
            Market
          </button>
          <button
            type="button"
            onClick={() => setOrderType("limit")}
            className={`rx-seg__item${orderType === "limit" ? " is-active" : ""}`}
            aria-pressed={orderType === "limit"}
          >
            Limit
          </button>
        </div>
      </div>

      <PriceWell
        label="Current market price"
        value={formatPrice(
          selectedOutcome === "Yes" ? currentYesPrice : currentNoPrice
        )}
      />

      {/* Size/Amount Input */}
      <AmountField
        id={amountId}
        label={activeTab === "buy" ? "Amount ($)" : "Size (shares)"}
        aside={
          hasWallet ? (
            activeTab === "buy" ? (
              <>Available: <b>{formatCurrency(usdcBalance ?? 0)}</b></>
            ) : selectedOutcome ? (
              <>Available shares: <b>{formatShares(availableShares)}</b></>
            ) : (
              <>
                Available: Yes <b>{formatShares(availableSharesYes)}</b>, No{" "}
                <b>{formatShares(availableSharesNo)}</b>
              </>
            )
          ) : undefined
        }
        prefix={activeTab === "buy" ? "$" : undefined}
        value={size}
        onChange={handleSizeChange}
        disabled={isSubmitting}
        pcts={
          hasWallet
            ? ([25, 50, 75, 100] as const).map((pct) => ({
                label: pct === 100 ? "Max" : `${pct}%`,
                onClick: () => handlePercentClick(pct),
                disabled:
                  isSubmitting ||
                  (activeTab === "buy"
                    ? (usdcBalance ?? 0) <= 0
                    : availableShares <= 0),
              }))
            : undefined
        }
      />

      {/* Limit Price Input */}
      {orderType === "limit" && (
        <div className="rx-field mk-amount">
          <div className="mk-amount__top">
            <label className="rx-label" htmlFor={limitId}>
              Limit price (¢)
            </label>
          </div>
          <div className="rx-input">
            <input
              id={limitId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={limitPrice}
              onChange={(e) => handleLimitPriceChange(e.target.value)}
              placeholder="0"
              maxLength={2}
              disabled={isSubmitting}
            />
            <span className="rx-num mk-amount__suf" aria-hidden="true">¢</span>
          </div>
          <p className="rx-help">Enter 1-99 (e.g., 55 = $0.55 or 55¢)</p>
        </div>
      )}

      {/* Order Summary / To Win - Shows when size/amount and outcome are selected */}
      {selectedOutcome &&
        (() => {
          const inputAmount = parseFloat(size) || 0;
          if (inputAmount <= 0) return null;

          const currentPrice =
            selectedOutcome === "Yes" ? currentYesPrice : currentNoPrice;
          let effectivePrice: number;

          if (orderType === "limit") {
            const limitPriceNum = limitPrice ? parseInt(limitPrice) : 0;
            if (isNaN(limitPriceNum) || limitPriceNum === 0) {
              effectivePrice = 0;
            } else {
              effectivePrice = convertCentsToPrice(limitPriceNum);
            }
          } else {
            effectivePrice = currentPrice;
          }

          // For buy orders, show "To win" section
          if (activeTab === "buy" && effectivePrice > 0) {
            // Potential win = amount / price (e.g., $1 / $0.008 = $125)
            const potentialWin = inputAmount / effectivePrice;

            return (
              <div className="rx-well mk-win">
                <span className="mk-win__label">
                  To win
                  <span>Avg. price {formatPrice(effectivePrice)}</span>
                </span>
                <span className="mk-win__value">
                  {formatCurrency(potentialWin)}
                </span>
              </div>
            );
          }

          // For sell orders, show "You'll receive" section
          // For sell orders, inputAmount is already in shares
          // Amount you'll receive = shares * sell_price (e.g., 125 shares * $0.007 = $0.88)
          if (activeTab === "sell" && effectivePrice > 0) {
            const sharesForSell = inputAmount;
            const amountYoullReceive = sharesForSell * effectivePrice;

            return (
              <div className="rx-well mk-win">
                <span className="mk-win__label">
                  You&apos;ll receive
                  <span>Avg. price {formatPrice(effectivePrice)}</span>
                </span>
                <span className="mk-win__value">
                  {formatCurrency(amountYoullReceive)}
                </span>
              </div>
            );
          }

          return null;
        })()}

      {/* Profit/Loss Display - Only show on Sell tab when user has a position */}
      {activeTab === "sell" &&
        hasWallet &&
        profitLoss !== null &&
        userPosition &&
        availableShares > 0 && (
          <div className="rx-well mk-pnl">
            <span>Profit / loss if you sell now</span>
            <b className={profitLoss >= 0 ? "is-up" : "is-down"}>
              {profitLoss >= 0
                ? `+${formatCurrency(profitLoss)}`
                : `-${formatCurrency(Math.abs(profitLoss))}`}
            </b>
          </div>
        )}

      {/* Polymarket cash (pUSD, 1:1 with USDC) */}
      {hasWallet && (
        <p className="mk-balance">
          USDC balance <b>${formattedUsdcBalance}</b>
        </p>
      )}

      {/* Region-blocked notice (design/blocked.html, compact). Close-only regions can still sell. */}
      {isFullyBlocked ? (
        <RegionBlockedNotice country={geoblockStatus?.country} />
      ) : isGeoblocked ? (
        <RegionBlockedNotice
          country={geoblockStatus?.country}
          title="Buying not available in your region"
          text={`Polymarket only lets you sell or claim positions where you're connecting from${
            geoblockStatus?.country ? ` (${geoblockStatus.country})` : ""
          }.`}
        />
      ) : null}

      {/* Combined Trade/Initialize Button */}
      <button
        type="button"
        onClick={handleTrade}
        disabled={isTradeDisabled}
        className="rx-btn rx-btn--primary rx-btn--l rx-btn--block mk-ticket__cta"
      >
        {isSettingUp
          ? "Setting up…"
          : isSubmitting
          ? "Submitting..."
          : !authenticated
          ? activeTab === "buy"
            ? "Place order"
            : "Sell"
          : disableReason
          ? disableReason
          : activeTab === "buy"
          ? "Place order"
          : "Sell"}
      </button>

      <LoginModal
        isOpen={showLoginModal}
        onClose={() => setShowLoginModal(false)}
      />
    </div>
  );
}
