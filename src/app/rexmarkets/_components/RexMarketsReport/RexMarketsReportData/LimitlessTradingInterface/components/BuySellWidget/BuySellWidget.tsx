"use client";

import { useState, useCallback, useEffect, useMemo, useId } from "react";
import { showTradeCard } from "@/lib/tradeCard";
import { useQueryClient } from "@tanstack/react-query";
import { formatPrice } from "@/utils/polymarketTrading";
import { formatShares, formatCurrency } from "@/utils/format";
import { isValidSize, MIN_ORDER_SIZE, LIMITLESS_MIN_ORDER_USD } from "@/utils/validation";
import { isValidPriceCents } from "@/utils/validation";
import { useWallet } from "@/contexts/WalletContext";
import {
  useLimitlessOrder,
  useLimitlessTradingStatus,
  type LimitlessTradeStep,
} from "@/hooks/useLimitlessOrder";
import { buyCashNeededRaw, maxBuySpend, toRaw, type LimitlessVenue } from "@/lib/limitless/order";
import {
  showSuccessNotification,
  showErrorNotification,
  showInfoNotification,
} from "@/components/ui/notification";
import { minBuyBudget, tradeFeeConfig } from "@/lib/tradeFee/fee";
import { unpaidFeeText } from "@/lib/tradeFee/pay";
import LoginModal from "@/components/ui/modal/LoginModal";
import { Select, type SelectOption } from "@/components/ui/Select";
import {
  AmountField,
  PriceWell,
  SideSeg,
  TicketHead,
  TradeFeeNote,
  YesNoPair,
} from "../../../shared/marketUi";

export type { LimitlessVenue };

/** One market option when event has multiple markets (for dropdown) */
export type LimitlessMarketOption = {
  slug: string;
  title: string;
  yesPrice: number;
  noPrice: number;
  venue: LimitlessVenue | null;
  positionIds: string[] | null;
  feeEnabled?: boolean;
};

type BuySellWidgetProps = {
  currentYesPrice: number;
  currentNoPrice: number;
  /** What a Yes / No share sells for now (best bid side of the book). Defaults to the buy prices. */
  sellYesPrice?: number;
  sellNoPrice?: number;
  onBuyClick?: (outcome: "Yes" | "No") => void;
  onSellClick?: (outcome: "Yes" | "No") => void;
  symbolImageUrl?: string;
  marketTitle?: string;
  marketSlug?: string;
  venue?: LimitlessVenue | null;
  positionIds?: string[] | null;
  /** market.metadata.fee: taker fee on (new venues: up to 5% reserve on buys). */
  feeEnabled?: boolean;
  /** List of markets for dropdown (when event has multiple markets). When length > 1, market Select is shown. */
  marketsForTrading?: LimitlessMarketOption[];
  /** Index of selected market in marketsForTrading. */
  selectedMarketIndex?: number;
  /** Called when user selects a different market in the dropdown. */
  onMarketIndexChange?: (index: number) => void;
  /** Available shares for sell (per selected outcome). When Sell is selected, shown as "Available shares: X.XX" */
  availableShares?: number;
  /** Yes shares held in this market (positions' tokensBalance). Sell tab shows Yes price only if > 0. */
  availableYesShares?: number;
  /** No shares held in this market (positions' tokensBalance). Sell tab shows No price only if > 0. */
  availableNoShares?: number;
  /** USDC balance (numeric) for 25%/50%/75%/Max on Buy. Optional. */
  usdcBalance?: number;
  /** Formatted USDC string for display (e.g. "1.00"). Optional. */
  usdcBalanceFormatted?: string;
  /** Formatted native balance on Base for display (e.g. "0.05"). Optional. */
  nativeBalanceFormatted?: string;
  /** Label for native balance, e.g. "Base". Shown as (X.XX Base). Optional. */
  nativeLabel?: string;
  /** When opening in a modal, pre-select this outcome (e.g. from order book click). */
  initialOutcome?: "Yes" | "No";
};

const STEP_LABEL: Record<Exclude<LimitlessTradeStep, "idle">, string> = {
  network: "Switching to Base…",
  account: "Confirm in your wallet…",
  approve: "Approving…",
  sign: "Sign in your wallet…",
  submit: "Placing order…",
  fee: "Confirm the RaptorX fee…",
};

/** A buy's amount also covers RaptorX's fee (lib/tradeFee), so Limitless's minimum order needs a little more. */
const FEE = tradeFeeConfig();
const MIN_BUY_USD = FEE ? minBuyBudget(LIMITLESS_MIN_ORDER_USD, FEE.bps) : LIMITLESS_MIN_ORDER_USD;

/** Shares as an input string (up to 6 decimals, no trailing zeros). */
const sharesInput = (n: number) => (n > 0 ? String(Math.floor(n * 1e6) / 1e6) : "0");

export default function BuySellWidget({
  currentYesPrice,
  currentNoPrice,
  sellYesPrice: sellYesBook,
  sellNoPrice: sellNoBook,
  onBuyClick,
  onSellClick,
  symbolImageUrl,
  marketTitle,
  marketSlug,
  venue,
  positionIds,
  feeEnabled = false,
  marketsForTrading = [],
  selectedMarketIndex = 0,
  onMarketIndexChange,
  availableShares: availableSharesProp = 0,
  availableYesShares = 0,
  availableNoShares = 0,
  usdcBalance = 0,
  usdcBalanceFormatted = "0.00",
  nativeBalanceFormatted = "0",
  nativeLabel = "Base",
  initialOutcome,
}: BuySellWidgetProps) {
  const [activeTab, setActiveTab] = useState<"buy" | "sell">("buy");
  const [selectedOutcome, setSelectedOutcome] = useState<"Yes" | "No" | null>(initialOutcome ?? null);
  const [size, setSize] = useState("");
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [limitPrice, setLimitPrice] = useState("");
  const [showLoginModal, setShowLoginModal] = useState(false);

  useEffect(() => {
    if (initialOutcome) setSelectedOutcome(initialOutcome);
  }, [initialOutcome]);

  const marketOptions: SelectOption[] = useMemo(() => {
    if (marketsForTrading.length > 0) {
      return marketsForTrading.map((m, index) => ({
        value: String(index),
        label: m.title,
      }));
    }
    return [];
  }, [marketsForTrading]);

  const selectedMarketValue = useMemo(() => {
    if (marketsForTrading.length > 0) {
      const idx = Math.max(0, Math.min(selectedMarketIndex, marketsForTrading.length - 1));
      return String(idx);
    }
    return "0";
  }, [marketsForTrading.length, selectedMarketIndex]);

  const handleMarketChange = useCallback(
    (value: string) => {
      if (marketsForTrading.length > 0 && onMarketIndexChange) {
        const index = parseInt(value, 10);
        if (!isNaN(index) && index >= 0 && index < marketsForTrading.length) {
          onMarketIndexChange(index);
        }
      }
    },
    [marketsForTrading.length, onMarketIndexChange],
  );

  const queryClient = useQueryClient();
  const { authenticated } = useWallet();
  const { placeOrder, step, isSubmitting } = useLimitlessOrder();
  // Partner access (server token) and Limitless's maintenance mode. Reads (prices, book, positions) work either way.
  const { data: tradingStatus } = useLimitlessTradingStatus();
  const tradingConfigured = tradingStatus?.configured === true;
  const tradingMode = tradingStatus?.mode ?? "normal";
  const tradingPaused = tradingMode === "disabled" || tradingMode === "cancel_only";
  const postOnlyMode = tradingMode === "post_only";

  const canTrade = !!marketSlug && !!venue?.exchange && (positionIds?.length ?? 0) >= 2;

  // Sell tab: what a share sells for now (bid side), only for outcomes held; Buy tab: what a share costs (ask side).
  const sellYesPrice = (availableYesShares ?? 0) > 0 ? (sellYesBook ?? currentYesPrice) : 0;
  const sellNoPrice = (availableNoShares ?? 0) > 0 ? (sellNoBook ?? currentNoPrice) : 0;
  const displayYesPrice = activeTab === "sell" ? sellYesPrice : currentYesPrice;
  const displayNoPrice = activeTab === "sell" ? sellNoPrice : currentNoPrice;

  const currentPrice = selectedOutcome === "Yes" ? displayYesPrice : selectedOutcome === "No" ? displayNoPrice : 0;
  const priceDisplay = typeof currentPrice === "number" ? formatPrice(currentPrice) : "—";

  // For sell tab, available shares = selected outcome's shares (or 0 if none selected)
  const availableShares =
    activeTab === "sell" && (availableYesShares !== undefined || availableNoShares !== undefined)
      ? selectedOutcome === "Yes"
        ? (availableYesShares ?? 0)
        : selectedOutcome === "No"
          ? (availableNoShares ?? 0)
          : 0
      : availableSharesProp;

  /** The most a buy can spend: new fee-enabled venues keep up to 5% of the order for the fee. */
  const maxBuy = maxBuySpend(usdcBalance, venue, feeEnabled);

  const handleOutcomeSelect = useCallback((outcome: "Yes" | "No") => {
    setSelectedOutcome(outcome);
  }, []);

  // 25%, 50%, 75%, Max: for buy use % of what can be spent ($), for sell use % of available shares
  const handlePercentClick = useCallback(
    (percent: 25 | 50 | 75 | 100) => {
      const pct = percent / 100;
      if (activeTab === "buy") {
        const amount = Math.max(0, Math.floor(pct * maxBuy * 100) / 100);
        setSize(amount.toFixed(2));
      } else {
        // Max sells every share held (no rounding up past the balance)
        setSize(sharesInput(Math.max(0, percent === 100 ? availableShares : pct * availableShares)));
      }
    },
    [activeTab, maxBuy, availableShares],
  );

  const handleTradeClick = useCallback(async () => {
    if (!selectedOutcome || !size) return;

    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    if (!tradingConfigured || tradingPaused) return;

    if (!canTrade || !venue || !positionIds) {
      showErrorNotification("Trading unavailable", "Market data not ready for trading.");
      return;
    }
    const slug = (marketSlug ?? "").trim();

    const sizeNum = parseFloat(size) || 0;
    const isLimit = orderType === "limit";
    if (postOnlyMode && !isLimit) {
      showErrorNotification("Limit orders only", "Limitless takes only limit orders right now.");
      return;
    }
    let limit: number | undefined;
    if (isLimit) {
      const cents = parseInt(limitPrice, 10);
      if (!limitPrice || !isValidPriceCents(cents)) {
        showErrorNotification("Invalid price", "Limit price must be 1–99¢");
        return;
      }
      limit = cents / 100;
    }

    if (activeTab === "buy") {
      if (sizeNum < MIN_BUY_USD) {
        showErrorNotification(
          "Minimum order",
          `Min. amount is $${MIN_BUY_USD} USDC. Set amount to at least $${MIN_BUY_USD}.`
        );
        return;
      }
      if (buyCashNeededRaw(Number(toRaw(sizeNum)), venue, feeEnabled) > toRaw(usdcBalance)) {
        showErrorNotification(
          "Insufficient balance",
          sizeNum <= usdcBalance
            ? "Keep about 5% extra USDC for the trading fee, or lower the amount."
            : "Add funds to buy. Deposit USDC on Base to place this order."
        );
        return;
      }
    } else {
      if (availableShares <= 0) {
        showErrorNotification("No shares to sell", "You have no contracts for this outcome.");
        return;
      }
      if (!isValidSize(sizeNum)) {
        showErrorNotification("Invalid size", `Size must be greater than ${MIN_ORDER_SIZE}`);
        return;
      }
    }

    const tokenId = selectedOutcome === "Yes" ? positionIds[0] : positionIds[1];
    const result = await placeOrder({
      marketSlug: slug,
      venue,
      tokenId,
      feeEnabled,
      side: activeTab === "buy" ? "BUY" : "SELL",
      orderType: isLimit ? "GTC" : "FOK",
      usd: activeTab === "buy" ? sizeNum : undefined,
      shares: activeTab === "sell" ? Math.min(sizeNum, availableShares) : undefined,
      sharesBalance: activeTab === "sell" ? availableShares : undefined,
      price: limit,
      postOnly: isLimit && postOnlyMode ? true : undefined,
    });

    if (!result.ok) {
      if (result.code === "CANCELLED") return;
      const isResolved = /closed|resolved/i.test(result.error);
      showErrorNotification(isResolved ? "Market closed" : "Order failed", result.error);
      return;
    }
    if (result.state === "not_filled") {
      showErrorNotification("Not filled", "There weren't enough offers to fill it. Nothing was spent.");
      queryClient.invalidateQueries({ queryKey: ["limitless-orderbook", slug] });
      return;
    }

    const filled = result.state === "filled";
    const sellShares = result.amounts.makerAmount / 1e6;
    const estimateUsd = activeTab === "buy" ? sizeNum : sellShares * (limit ?? currentPrice);
    showSuccessNotification(
      filled ? "Order filled" : result.state === "resting" ? "Order placed" : "Order sent",
      filled
        ? "Your Limitless trade is done."
        : result.state === "resting"
          ? "Your limit order is on the book. It fills when someone matches it."
          : "Limitless is filling your order. Check My orders in a moment."
    );
    // the trade card (designer PR #7): "filled" only when Limitless matched it
    showTradeCard({
      side: activeTab === "buy" ? "buy" : "sell",
      usd: filled && result.filledUsd ? result.filledUsd : estimateUsd,
      market: marketTitle || "Limitless market",
      outcome: selectedOutcome ?? "Yes",
      venue: "limitless",
      filled,
    });
    if (result.fee.status === "unpaid") showInfoNotification("RaptorX fee not paid", unpaidFeeText(result.fee));
    setSize("");
    setLimitPrice("");
    if (activeTab === "buy" && onBuyClick) onBuyClick(selectedOutcome);
    if (activeTab === "sell" && onSellClick) onSellClick(selectedOutcome);
    queryClient.invalidateQueries({ queryKey: ["limitless-portfolio-trades"] });
    queryClient.invalidateQueries({ queryKey: ["limitless-portfolio-positions"] });
    queryClient.invalidateQueries({ queryKey: ["baseBalance"] });
    if (slug) {
      queryClient.invalidateQueries({ queryKey: ["limitless-orderbook", slug] });
    }
  }, [
    marketTitle,
    selectedOutcome,
    size,
    activeTab,
    orderType,
    limitPrice,
    currentPrice,
    authenticated,
    tradingConfigured,
    tradingPaused,
    postOnlyMode,
    canTrade,
    marketSlug,
    venue,
    positionIds,
    feeEnabled,
    usdcBalance,
    availableShares,
    placeOrder,
    queryClient,
    onBuyClick,
    onSellClick,
  ]);

  // No separate "Initialize trading" step (owner, 2026-12-08): Buy / Sell sets up the wallet's Limitless account
  // and approvals when needed and places the order in the same click (useLimitlessOrder).
  const buyAmount = parseFloat(size) || 0;
  const isBelowMinBuy = activeTab === "buy" && buyAmount < MIN_BUY_USD;
  const tradingOpen = tradingConfigured && !tradingPaused;
  const isTradeDisabled = isSubmitting || (!!tradingStatus && !tradingOpen)
    ? true
    : !authenticated
      ? false
      : !tradingStatus
        ? true
        : isBelowMinBuy
          ? true
          : !selectedOutcome ||
            !size ||
            !canTrade ||
            (postOnlyMode && orderType === "market") ||
            (activeTab === "buy" && usdcBalance < buyAmount) ||
            (activeTab === "sell" && availableShares <= 0) ||
            (orderType === "limit" && (!limitPrice || !isValidPriceCents(parseInt(limitPrice, 10))));

  const handlePrimaryAction = useCallback(async () => {
    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    await handleTradeClick();
  }, [authenticated, handleTradeClick]);

  const fieldUid = useId().replace(/:/g, "");
  const amountId = `ll-amount-${fieldUid}`;
  const limitId = `ll-limit-${fieldUid}`;

  const primaryButtonLabel = isSubmitting
    ? step !== "idle"
      ? STEP_LABEL[step]
      : "Submitting…"
    : activeTab === "buy" && buyAmount < MIN_BUY_USD
      ? `Minimum: $${MIN_BUY_USD} USDC`
      : !authenticated
        ? activeTab === "buy"
          ? "Place order"
          : "Sell"
        : activeTab === "buy"
            ? `Buy ${selectedOutcome || ""}`
            : `Sell ${selectedOutcome || ""}`;

  /** Calm notice in place of trading when it isn't open (prices, the book and positions still load). */
  const tradingNotice = !tradingStatus
    ? null
    : !tradingConfigured
      ? "Limitless trading opens soon. Prices, the order book and your positions are live."
      : tradingPaused
        ? "Limitless trading is paused for maintenance. Try again soon."
        : postOnlyMode && orderType === "market"
          ? "Limitless takes only limit orders right now."
          : null;

  return (
    <div className="mk-ticket">
      {/* Mini market head */}
      <TicketHead imageUrl={symbolImageUrl} title={marketTitle || "Market"} />

      {/* Buy / Sell and the market picker (events with several markets) */}
      <div className="mk-ticket__row">
        <SideSeg
          value={activeTab}
          onChange={(side) => {
            setActiveTab(side);
            setSelectedOutcome(null);
          }}
        />
        {marketsForTrading.length > 1 && (
          <Select
            value={selectedMarketValue}
            onChange={handleMarketChange}
            options={marketOptions}
            placeholder="Market"
            className="mk-select"
            searchable
            searchPlaceholder="Search options..."
          />
        )}
      </div>

      {/* Yes / No */}
      <YesNoPair
        selected={selectedOutcome}
        yesPrice={formatPrice(displayYesPrice)}
        noPrice={formatPrice(displayNoPrice)}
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
        value={selectedOutcome ? priceDisplay : "—"}
      />

      <AmountField
        id={amountId}
        label={activeTab === "buy" ? "Amount ($)" : "Size (shares)"}
        aside={
          activeTab === "buy" ? (
            <>Available: <b>{formatCurrency(usdcBalance)}</b></>
          ) : (
            <>
              Available: Yes <b>{formatShares(availableYesShares)}</b>, No{" "}
              <b>{formatShares(availableNoShares)}</b>
            </>
          )
        }
        prefix={activeTab === "buy" ? "$" : undefined}
        value={size}
        onChange={(value) => setSize(value.replace(/[^0-9.]/g, ""))}
        pcts={([25, 50, 75, 100] as const).map((pct) => ({
          label: pct === 100 ? "Max" : `${pct}%`,
          onClick: () => handlePercentClick(pct),
          disabled:
            isSubmitting ||
            (activeTab === "buy" ? usdcBalance <= 0 : availableShares <= 0),
        }))}
      />
      {activeTab === "buy" && (
        <p className="mk-note">
          Min. amount is <b>${MIN_BUY_USD}</b>
        </p>
      )}

      <p className="mk-balance">
        USDC balance <b>${usdcBalanceFormatted}</b> (
        <b>
          {nativeBalanceFormatted} {nativeLabel}
        </b>
        )
      </p>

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
              onChange={(e) => setLimitPrice(e.target.value.replace(/\D/g, "").slice(0, 2))}
              placeholder="1-99"
            />
            <span className="rx-num mk-amount__suf" aria-hidden="true">¢</span>
          </div>
        </div>
      )}

      {tradingNotice && (
        <p className="mk-note" role="status">
          {tradingNotice}
        </p>
      )}

      <button
        type="button"
        onClick={handlePrimaryAction}
        disabled={isTradeDisabled}
        className="rx-btn rx-btn--primary rx-btn--l rx-btn--block mk-ticket__cta"
      >
        {primaryButtonLabel}
      </button>
      <TradeFeeNote side={activeTab} />

      <LoginModal
        isOpen={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        onSuccess={() => setShowLoginModal(false)}
      />
    </div>
  );
}
