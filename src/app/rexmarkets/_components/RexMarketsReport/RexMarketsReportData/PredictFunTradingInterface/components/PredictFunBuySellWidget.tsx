"use client";

import { useState, useCallback, useMemo, useEffect, useId } from "react";
import { showTradeCard } from "@/lib/tradeCard";
import { formatPrice } from "@/utils/polymarketTrading";
import { moveToChain } from "@/lib/wallet/evmChain";
import { BigNumber, Contract } from "ethers";
import { buyOrderBudget, minBuyBudget, tradeFeeConfig } from "@/lib/tradeFee/fee";
import { payTradeFee, unpaidFeeText } from "@/lib/tradeFee/pay";
import LoginModal from "@/components/ui/modal/LoginModal";
import DepositWithdrawModal from "@/components/ui/modal/DepositWithdrawModal";
import {
  showErrorNotification,
  showSuccessNotification,
  showInfoNotification,
} from "@/components/ui/notification/index";
import { useMyriadBscBalances } from "@/hooks/useMyriadBscBalances";
import { usePredictFunPositions } from "@/hooks/usePredictFunPositions";
import { usePredictFunAuthJwt } from "@/hooks/usePredictFunAuthJwt";
import { usePredictFunOrderBook } from "@/hooks/usePredictFunOrderBook";
import { usePredictFunSigner } from "@/hooks/usePredictFunSigner";
import { resolvePredictFunSellableShares } from "@/lib/predictfun/resolvePredictFunSellShares";
import { findPredictFunMarketPosition } from "@/lib/predictfun/resolvePredictFunMarketPosition";
import {
  isPredictFunMarketResolved,
  isPredictFunMarketTradable,
} from "@/lib/predictfun/predictFunMarketLifecycle";
import { usePredictFunRedeem } from "@/hooks/usePredictFunRedeem";
import {
  appendPredictFunRedeemHistory,
  buildPredictFunRedeemLockKey,
  readPredictFunRedeemLocks,
  writePredictFunRedeemLock,
} from "@/lib/predictfun/predictFunRedeemHistory";
import { predictFunPositionsAddressCandidates } from "@/lib/predictfun/positionsAddress";
import { Select, type SelectOption } from "@/components/ui/Select";
import { AmountField, TicketHead, TradeFeeNote, YesNoPair } from "../../shared/marketUi";
import "@/styles/pages/market-venues-b.css";
import type { PredictFunApiMarket, PredictFunOutcome } from "@/lib/predictfun/mapPredictFunMarketRow";
import {
  buildPredictFunLimitOrder,
  buildPredictFunTypedData,
  hashPredictFunTypedData,
  PREDICT_FUN_ADDRESSES_BY_CHAIN_ID,
  predictFunExchangeAddress,
  type PredictFunChainId,
} from "@/lib/predictfun/orderEip712";
import { resolvePredictFunTradePrice01 } from "@/lib/predictfun/predictFunOutcomePrices";
import {
  buildPredictFunLimitOrderAmounts,
  predictFunLimitPrice01FromCents,
  predictFunPriceDecimals,
  PREDICT_FUN_MIN_ORDER_USD,
} from "@/lib/predictfun/predictFunLimitOrderAmounts";
import {
  buildPredictFunMarketOrderAmounts,
  predictFunBookForOutcome,
  predictFunUsdToWei,
  PREDICT_FUN_MARKET_ORDER_TTL_SEC,
  PREDICT_FUN_MARKET_SLIPPAGE_BPS,
} from "@/lib/predictfun/predictFunMarketOrder";
import { ensurePredictFunTradeApprovals } from "@/lib/predictfun/predictFunApprovals";
import {
  encodePredictFunKernelExecution,
  PREDICT_FUN_KERNEL_EXEC_MODE,
  PREDICT_FUN_KERNEL_EXECUTE_ABI,
  predictFunSmartAccountOrNull,
} from "@/lib/predictfun/predictFunKernel";
import { friendlyPredictFunError, PredictFunTxPendingError } from "@/lib/predictfun/predictFunTx";
import {
  pollPredictFunOrderState,
  readPredictFunOrderState,
} from "@/lib/predictfun/predictFunOpenOrders";
import { authenticatePredictFun } from "@/lib/predictfun/predictFunClientAuth";
import { signPredictFunAccountOrderHash } from "@/lib/predictfun/predictAccountSigning";

type OutcomeOpt = { index: number; title: string; price: number };

type SubMarketOption = {
  id: string;
  title: string;
  chance?: number;
  imageUrl?: string;
};

type PredictFunBuySellWidgetProps = {
  marketId: string;
  marketRaw?: PredictFunApiMarket | null;
  outcomeOptions: OutcomeOpt[];
  selectedOutcomeIndex: number;
  onOutcomeIndexChange?: (idx: number) => void;
  marketTitle?: string;
  categorySlug?: string | null;
  relatedMarketIds?: string[];
  symbolImageUrl?: string;
  subMarketOptions?: SubMarketOption[];
  selectedSubMarketId?: string | null;
  onSubMarketIdChange?: (id: string) => void;
};

function parseUsdInput(s: string): number {
  const t = (s ?? "").trim();
  if (!t) return 0;
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  return n;
}

function getOutcomeRawForSelected(
  marketRaw: PredictFunApiMarket | null | undefined,
  selectedOutcomeIndex: number
): PredictFunOutcome | null {
  const outs = Array.isArray(marketRaw?.outcomes) ? marketRaw!.outcomes! : [];
  const match = outs.find((o) => Number(o?.indexSet) === Number(selectedOutcomeIndex));
  return match ?? outs[0] ?? null;
}

/** Order fields that only MARKET orders carry (dev.predict.fun/trading/place-orders). */
type MarketOrderFields = { slippageBps: string; isMinAmountOut: boolean };

/** A buy's amount also covers RaptorX's fee (lib/tradeFee), so Predict.fun's 1 USDT minimum needs a little more. */
const FEE = tradeFeeConfig();
const MIN_BUY_USD = FEE ? minBuyBudget(PREDICT_FUN_MIN_ORDER_USD, FEE.bps) : PREDICT_FUN_MIN_ORDER_USD;

/**
 * Fully wired buy/sell panel for Predict.fun. One click does everything the order needs: switch to BNB Chain, sign
 * in (one free signature, saved 24 h), approve USDT or shares when missing (bounded waits), sign the order, send it,
 * then read back whether it filled. Market orders walk the book with 2% slippage and never rest; limit orders rest
 * until filled or cancelled (Open orders).
 */
export default function PredictFunBuySellWidget({
  marketId,
  marketRaw,
  outcomeOptions,
  selectedOutcomeIndex,
  onOutcomeIndexChange,
  marketTitle,
  categorySlug: categorySlugProp,
  relatedMarketIds = [],
  symbolImageUrl,
  subMarketOptions = [],
  selectedSubMarketId,
  onSubMarketIdChange,
}: PredictFunBuySellWidgetProps) {
  const [activeTab, setActiveTab] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [limitPrice, setLimitPrice] = useState("");
  const [size, setSize] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showDepositModal, setShowDepositModal] = useState(false);
  const [redeemedLockKeys, setRedeemedLockKeys] = useState<Set<string>>(new Set());
  const amountId = `predictfun-amount-${useId().replace(/:/g, "")}`;
  const limitId = `predictfun-limit-${useId().replace(/:/g, "")}`;

  const { redeem, isRedeeming: isRedeemingPosition } = usePredictFunRedeem();

  const selected =
    outcomeOptions.find((o) => o.index === selectedOutcomeIndex) ??
    outcomeOptions[0];

  const yesOption =
    outcomeOptions.find((o) => /^(yes|up)$/i.test(o.title)) ?? outcomeOptions[0];
  const noOption =
    outcomeOptions.find((o) => /^(no|down)$/i.test(o.title)) ??
    outcomeOptions[1] ??
    outcomeOptions[0];
  const firstOutcomeLabel = yesOption?.title?.trim() || "Yes";
  const secondOutcomeLabel = noOption?.title?.trim() || "No";
  const currentYesPrice = yesOption?.price ?? 0;
  const currentNoPrice = noOption?.price ?? 0;
  const selectedOutcomeKind: "Yes" | "No" = /^(no|down)$/i.test(selected?.title ?? "")
    ? "No"
    : "Yes";

  const handleOutcomeSelect = useCallback(
    (outcome: "Yes" | "No") => {
      const opt = outcome === "Yes" ? yesOption : noOption;
      if (opt) onOutcomeIndexChange?.(opt.index);
    },
    [yesOption, noOption, onOutcomeIndexChange]
  );

  const subMarketSelectOptions: SelectOption[] = useMemo(
    () =>
      subMarketOptions.map((m) => ({
        value: m.id,
        label: m.title,
      })),
    [subMarketOptions]
  );

  const { authenticated, privyReady, walletsReady, wallet, eoaAddress, signer } = usePredictFunSigner();

  const positionsEnabled = Boolean(authenticated && eoaAddress);
  const {
    jwt: predictJwt,
    tradingAddress: predictTradingAddress,
    chainId: predictChainId,
  } = usePredictFunAuthJwt(signer, eoaAddress, positionsEnabled);

  const positionAddressCandidates = useMemo(() => {
    if (!eoaAddress) return [];
    return predictFunPositionsAddressCandidates(
      eoaAddress,
      predictChainId,
      predictTradingAddress
    );
  }, [eoaAddress, predictChainId, predictTradingAddress]);

  const { positions, isLoading: positionsLoading, refetch: refetchPositions } =
    usePredictFunPositions(
      positionAddressCandidates[0] ?? null,
      positionsEnabled,
      predictJwt,
      positionAddressCandidates.slice(1),
      {
        walletAddress: eoaAddress,
        chainId: predictChainId,
        tradingAddress: predictTradingAddress,
      }
    );
  const {
    data: bscBalances,
    isLoading: bscBalancesLoading,
    refetch: refetchBscBalances,
  } = useMyriadBscBalances(eoaAddress, positionsEnabled);

  /** Buy orders spend on-chain BEP-20 USDT (same as Deposit modal), not Predict.fun API collateral. */
  const walletUsdtBalance = useMemo(() => {
    const v = bscBalances?.usdt;
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0;
  }, [bscBalances?.usdt]);

  const selectedOutcomeRaw = useMemo(
    () => getOutcomeRawForSelected(marketRaw, selectedOutcomeIndex),
    [marketRaw, selectedOutcomeIndex]
  );

  const selectedTokenId = String(
    (selectedOutcomeRaw as any)?.onChainId ?? (selectedOutcomeRaw as any)?.on_chain_id ?? ""
  ).trim();

  const availableSellShares = useMemo(() => {
    return resolvePredictFunSellableShares(positions, {
      marketId,
      marketTitle: marketTitle ?? marketRaw?.title ?? marketRaw?.question,
      categorySlug:
        categorySlugProp ??
        (marketRaw as { categorySlug?: string })?.categorySlug ??
        (marketRaw as { slug?: string })?.slug,
      relatedMarketIds,
      selectedOutcomeTitle: selected?.title,
      selectedTokenId,
    });
  }, [
    positions,
    marketId,
    marketTitle,
    marketRaw,
    categorySlugProp,
    relatedMarketIds,
    selected?.title,
    selectedTokenId,
  ]);

  const isBuy = activeTab === "buy";
  const isLimit = orderType === "limit";
  const availableAmount = isBuy ? walletUsdtBalance : Math.max(0, availableSellShares);
  const balancesLoading = isBuy ? bscBalancesLoading : positionsLoading;

  const handleQuickPercent = useCallback(
    (pct: 25 | 50 | 75 | 100) => {
      const value = (availableAmount * pct) / 100;
      if (!Number.isFinite(value) || value <= 0) {
        setSize("");
        return;
      }
      if (isBuy) {
        // round down: "Max" must not ask for a cent more than the balance
        setSize((Math.floor(value * 100) / 100).toFixed(2));
      } else {
        const rounded = Math.floor(value * 10000) / 10000;
        setSize(String(rounded));
      }
    },
    [availableAmount, isBuy]
  );

  const marketFlags = useMemo(() => {
    return {
      isNegRisk: Boolean((marketRaw as any)?.isNegRisk ?? false),
      isYieldBearing: Boolean((marketRaw as any)?.isYieldBearing ?? false),
    };
  }, [marketRaw]);

  const feeRateBps = Number((marketRaw as any)?.feeRateBps ?? 0) || 0;
  /** 2 = prices in 1¢ steps, 3 = 0.1¢ steps (the market's `decimalPrecision`). */
  const priceDecimals = predictFunPriceDecimals((marketRaw as { decimalPrecision?: unknown } | null | undefined)?.decimalPrecision);

  const marketTradable = useMemo(() => isPredictFunMarketTradable(marketRaw), [marketRaw]);
  const marketResolved = useMemo(() => isPredictFunMarketResolved(marketRaw), [marketRaw]);

  const positionFilter = useMemo(
    () => ({
      marketId,
      marketTitle: marketTitle ?? marketRaw?.title ?? marketRaw?.question,
      categorySlug:
        categorySlugProp ??
        (marketRaw as { categorySlug?: string })?.categorySlug ??
        (marketRaw as { slug?: string })?.slug,
      relatedMarketIds,
      selectedOutcomeTitle: selected?.title,
      selectedTokenId,
    }),
    [
      marketId,
      marketTitle,
      marketRaw,
      categorySlugProp,
      relatedMarketIds,
      selected?.title,
      selectedTokenId,
    ]
  );

  const marketPosition = useMemo(
    () => findPredictFunMarketPosition(positions, positionFilter, marketRaw),
    [positions, positionFilter, marketRaw]
  );

  const redeemLockKey = useMemo(() => {
    if (!marketPosition?.redeemParams) return null;
    return buildPredictFunRedeemLockKey(marketPosition.redeemParams);
  }, [marketPosition?.redeemParams]);

  useEffect(() => {
    if (!eoaAddress) return;
    setRedeemedLockKeys(readPredictFunRedeemLocks(eoaAddress, predictChainId));
  }, [eoaAddress, predictChainId, positions]);

  const redeemMode = Boolean(
    marketResolved &&
      marketPosition &&
      marketPosition.redeemEligible &&
      marketPosition.redeemParams &&
      redeemLockKey &&
      !redeemedLockKeys.has(redeemLockKey)
  );

  const { orderbook } = usePredictFunOrderBook(
    marketId,
    Boolean(marketId) && marketTradable
  );

  const tradePrice01 = useMemo(
    () =>
      resolvePredictFunTradePrice01({
        marketRaw,
        outcomeIndex: selectedOutcomeIndex,
        side: activeTab,
        orderbook: orderbook
          ? { bids: orderbook.bids, asks: orderbook.asks }
          : null,
      }),
    [marketRaw, selectedOutcomeIndex, activeTab, orderbook]
  );

  const displayYesPrice =
    selectedOutcomeKind === "Yes" && tradePrice01 > 0
      ? tradePrice01
      : currentYesPrice;
  const displayNoPrice =
    selectedOutcomeKind === "No" && tradePrice01 > 0
      ? tradePrice01
      : currentNoPrice;

  const limitPrice01 = useMemo(
    () => (isLimit ? predictFunLimitPrice01FromCents(limitPrice, priceDecimals) : null),
    [isLimit, limitPrice, priceDecimals]
  );

  const ensureChainAndConfig = useCallback(async (): Promise<{
    chainId: PredictFunChainId;
    isTestnet: boolean;
  }> => {
    const cfgRes = await fetch("/api/predictfun/config", { cache: "no-store" });
    if (!cfgRes.ok) throw new Error("Predict.fun is unavailable right now. Try again in a minute.");
    const cfg = (await cfgRes.json()) as { chainId: number; isTestnet: boolean };
    const chainId = (cfg.chainId === 97 ? 97 : 56) as PredictFunChainId;
    const isTestnet = Boolean(cfg.isTestnet);

    // the wallet and the provider `signer` uses, both on BNB Chain (lib/wallet/evmChain: Privy 3 left the provider
    // on Polygon, so the allowance check and signing went to the wrong chain and only a retry worked)
    const moved = await moveToChain(chainId, { wallet, signer, chainName: "BNB Smart Chain" });
    if (!moved.ok) throw new Error(moved.error);

    return { chainId, isTestnet };
  }, [wallet, signer]);


  const handleRedeem = useCallback(async () => {
    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    if (!signer || !eoaAddress) {
      showErrorNotification("Connect wallet", "Connect your EVM wallet to redeem.");
      return;
    }
    if (!marketPosition?.redeemParams || !redeemLockKey) {
      showErrorNotification("Nothing to redeem", "No redeemable position for this outcome.");
      return;
    }
    setIsSubmitting(true);
    try {
      const txHash = await redeem({
        rowKey: redeemLockKey,
        signer,
        walletAddress: eoaAddress,
        chainId: predictChainId,
        params: marketPosition.redeemParams,
        wallet: wallet ?? undefined,
      });
      appendPredictFunRedeemHistory(eoaAddress, predictChainId, {
        key: redeemLockKey,
        marketId,
        marketTitle: marketTitle ?? marketRaw?.title ?? "Market",
        slugForLink:
          categorySlugProp ??
          (marketRaw as { categorySlug?: string })?.categorySlug ??
          marketId,
        outcome: marketPosition.outcomeLabel,
        shares: marketPosition.shares,
        txHash,
        redeemedAt: Date.now(),
      });
      setRedeemedLockKeys((prev) => {
        const next = new Set(prev);
        next.add(redeemLockKey);
        writePredictFunRedeemLock(eoaAddress, predictChainId, next);
        return next;
      });
      showSuccessNotification(
        "Redeemed",
        txHash
          ? `Winnings claimed. Tx: ${txHash.slice(0, 10)}…`
          : "Winnings claimed successfully."
      );
      setSize("");
      void refetchPositions();
      void refetchBscBalances();
    } catch (e: unknown) {
      if (e instanceof PredictFunTxPendingError) {
        showInfoNotification("Still confirming", e.message);
        return;
      }
      const msg = friendlyPredictFunError(e);
      const friendly = /result.*not received|not resolved/i.test(msg)
        ? "This market isn't settled on-chain yet. Try again after it resolves."
        : msg;
      showErrorNotification("Redeem failed", friendly);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    authenticated,
    signer,
    eoaAddress,
    marketPosition,
    redeemLockKey,
    redeem,
    predictChainId,
    wallet,
    marketId,
    marketTitle,
    marketRaw,
    categorySlugProp,
    refetchPositions,
    refetchBscBalances,
  ]);

  const handleTrade = useCallback(async () => {
    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    if (!marketTradable) {
      showErrorNotification(
        "Market closed",
        marketResolved
          ? "This market has ended. Redeem winning shares instead of selling."
          : "Trading is not available for this market."
      );
      return;
    }
    if (!privyReady || !walletsReady) {
      showInfoNotification("Wallet loading", "Please wait a moment and try again.");
      return;
    }
    if (!wallet || !eoaAddress) {
      showErrorNotification("Connect wallet", "No EVM wallet found. Please connect/link an EVM wallet.");
      return;
    }
    if (!signer) {
      showErrorNotification(
        "Wallet not ready",
        "Wallet signer unavailable yet. Please wait a moment and try again."
      );
      return;
    }
    if (!selectedTokenId) {
      showErrorNotification("Unsupported market", "Missing outcome token id for this market.");
      return;
    }
    if (isLimit && limitPrice01 == null) {
      showErrorNotification(
        "Invalid price",
        priceDecimals === 3
          ? "Enter a limit price from 0.1¢ to 99.9¢."
          : "Enter a limit price from 1¢ to 99¢ (whole cents)."
      );
      return;
    }

    const n = parseUsdInput(size);
    if (!Number.isFinite(n) || n <= 0) {
      showErrorNotification("Invalid size", activeTab === "buy" ? "Enter an amount in USD." : "Enter share amount.");
      return;
    }

    if (positionsEnabled && balancesLoading) {
      showInfoNotification("Balance loading", "Please wait for your balance to load.");
      return;
    }

    if (availableAmount <= 0) {
      showErrorNotification(
        activeTab === "buy" ? "Insufficient balance" : "No shares to sell",
        activeTab === "buy"
          ? "You have no available USDT to place this order."
          : "You have no shares available for this outcome."
      );
      return;
    }

    if (n > availableAmount + 1e-9) {
      showErrorNotification(
        activeTab === "buy" ? "Insufficient balance" : "Insufficient shares",
        activeTab === "buy"
          ? `Amount exceeds available USDT (${availableAmount.toFixed(2)}).`
          : `Size exceeds available shares (${availableAmount.toFixed(4)}).`
      );
      return;
    }

    if (activeTab === "buy" && n < MIN_BUY_USD - 1e-9) {
      showErrorNotification(
        "Amount too small",
        `Minimum order size is $${MIN_BUY_USD.toFixed(2)} USD.`
      );
      return;
    }
    // a buy's amount covers the order and RaptorX's fee on it (lib/tradeFee)
    const orderUsd = activeTab === "buy" && FEE ? buyOrderBudget(n, FEE.bps) : n;

    setIsSubmitting(true);
    try {
      // limit amounts don't depend on the book: check them before any wallet prompt
      const limitAmounts =
        isLimit && limitPrice01 != null
          ? buildPredictFunLimitOrderAmounts(
              activeTab === "buy"
                ? { side: "buy", price01: limitPrice01, usdAmount: orderUsd, decimalPrecision: priceDecimals }
                : { side: "sell", price01: limitPrice01, quantityShares: n, decimalPrecision: priceDecimals }
            )
          : null;
      // market: an empty book or a too-small size shows up now, not after the wallet prompts (re-priced below)
      if (!limitAmounts && orderbook) {
        const cachedBook = predictFunBookForOutcome(orderbook, selectedOutcomeIndex, priceDecimals);
        buildPredictFunMarketOrderAmounts(
          activeTab === "buy"
            ? { side: "buy", book: cachedBook, valueUsd: orderUsd }
            : { side: "sell", book: cachedBook, shares: n }
        );
      }

      // 1. BNB Chain, 2. sign-in (saved 24 h), 3. approvals when missing: all inside this click
      const { chainId } = await ensureChainAndConfig();
      let auth = await authenticatePredictFun(signer);
      const smartAccount = predictFunSmartAccountOrNull(auth.walletAddress, auth.predictAccount);
      const tradingAddress = smartAccount ?? auth.walletAddress;

      await ensurePredictFunTradeApprovals({
        signer,
        chainId,
        maker: tradingAddress,
        marketFlags,
        side: activeTab,
        neededUsdtWei: BigNumber.from(
          limitAmounts ? limitAmounts.makerAmount : predictFunUsdToWei(activeTab === "buy" ? orderUsd : 0).toString()
        ),
        predictAccount: smartAccount,
      });

      // 4. amounts: limit as typed; market from a fresh book ("fetch the book immediately before ordering")
      let makerAmount: string;
      let takerAmount: string;
      let pricePerShareWei: string;
      let marketFields: MarketOrderFields | null = null;
      let expectedUsd: number;
      let bookNote = "";
      if (limitAmounts) {
        ({ makerAmount, takerAmount, pricePerShareWei } = limitAmounts);
        expectedUsd = limitAmounts.orderValueUsd;
      } else {
        const bookRes = await fetch(`/api/predictfun/orderbook?id=${encodeURIComponent(marketId)}`, {
          cache: "no-store",
        });
        if (!bookRes.ok) throw new Error("Couldn't load the order book. Try again.");
        const bookJson = await bookRes.json();
        const book = predictFunBookForOutcome(bookJson?.data ?? bookJson, selectedOutcomeIndex, priceDecimals);
        const m = buildPredictFunMarketOrderAmounts(
          activeTab === "buy"
            ? { side: "buy", book, valueUsd: orderUsd, slippageBps: PREDICT_FUN_MARKET_SLIPPAGE_BPS }
            : { side: "sell", book, shares: n, slippageBps: PREDICT_FUN_MARKET_SLIPPAGE_BPS }
        );
        ({ makerAmount, takerAmount, pricePerShareWei } = m);
        marketFields = { slippageBps: m.slippageBps, isMinAmountOut: m.isMinAmountOut };
        expectedUsd = m.expectedUsd;
        // a market order is sized to what the book holds
        const sharesSized = Number(m.sharesWei) / 1e18;
        if (activeTab === "buy" && m.expectedUsd < orderUsd - 0.01) {
          bookNote = ` Only $${m.expectedUsd.toFixed(2)} was for sale on the book.`;
        } else if (activeTab === "sell" && sharesSized < n - 0.0001) {
          bookNote = ` Only ${sharesSized.toFixed(2)} shares had buyers on the book.`;
        }
      }

      // 5. sign the order (market orders expire 5 minutes after they are built, as the SDK does)
      const order = buildPredictFunLimitOrder({
        maker: tradingAddress,
        signer: tradingAddress,
        tokenId: selectedTokenId,
        side: activeTab === "buy" ? 0 : 1,
        makerAmount,
        takerAmount,
        feeRateBps,
        expirationSec: marketFields
          ? Math.floor(Date.now() / 1000) + PREDICT_FUN_MARKET_ORDER_TTL_SEC
          : undefined,
      });

      const verifyingContract = predictFunExchangeAddress(chainId, marketFlags);
      const typedData = buildPredictFunTypedData({
        chainId,
        verifyingContract,
        order,
      });

      const hash = hashPredictFunTypedData(typedData);
      const signature = smartAccount
        ? await signPredictFunAccountOrderHash(signer, smartAccount, chainId, hash)
        : await (signer as any)._signTypedData(
            typedData.domain,
            (() => {
              const { EIP712Domain: _ignored, ...types } = typedData.types as any;
              return types;
            })(),
            typedData.message
          );

      const signedOrder = {
        ...order,
        signature,
        hash,
      };

      // 6. send it
      const submitOrder = async (jwt: string) =>
        fetch("/api/predictfun/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jwt,
            data: {
              order: signedOrder,
              pricePerShare: pricePerShareWei,
              strategy: marketFields ? "MARKET" : "LIMIT",
              ...(marketFields ?? {}),
            },
          }),
        });

      let res = await submitOrder(auth.jwt);
      if (res.status === 401) {
        auth = await authenticatePredictFun(signer, { forceRefresh: true });
        res = await submitOrder(auth.jwt);
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(String(err.error ?? "Predict.fun refused the order. Try again."));
      }
      const placed = (await res.json().catch(() => ({}))) as { data?: { orderHash?: string } };
      const orderHash = String(placed?.data?.orderHash ?? hash);

      // 7. 201 means accepted, not filled: read the order back for a few seconds
      const jwtForRead = auth.jwt;
      const state = await pollPredictFunOrderState(
        async () => {
          const r = await fetch(`/api/predictfun/orders/${orderHash}`, {
            cache: "no-store",
            headers: { Authorization: `Bearer ${jwtForRead}` },
          });
          return r.ok ? readPredictFunOrderState(await r.json()) : null;
        },
        { tries: marketFields ? 6 : 2 }
      );

      const side = activeTab === "buy" ? "buy" : "sell";
      const title = marketTitle ?? marketRaw?.title ?? marketRaw?.question ?? "Predict.fun market";
      const outcome = selected?.title || "Yes";
      const filledPart = state.filledFraction ?? 0;
      if (!marketFields && state.status === "OPEN" && filledPart > 0) {
        showSuccessNotification(
          "Order partly filled",
          `${Math.round(filledPart * 100)}% filled. The rest waits on the book under Open orders.`
        );
        showTradeCard({ side, usd: expectedUsd, market: title, outcome, venue: "predictfun", filled: false });
      } else if (state.status === "FILLED" || (marketFields && filledPart > 0)) {
        const fraction = state.filledFraction ?? 1;
        showSuccessNotification(
          "Order filled",
          `${side === "buy" ? "Bought" : "Sold"} ${outcome}${fraction < 0.999 ? ` (${Math.round(fraction * 100)}% filled)` : ""}.${bookNote}`
        );
        showTradeCard({ side, usd: expectedUsd * fraction, market: title, outcome, venue: "predictfun", filled: true });
      } else if (state.status && state.status !== "OPEN") {
        throw new Error(
          marketFields
            ? "Your order didn't fill: the price moved more than 2%. Try again."
            : "Predict.fun cancelled the order. Check your balance, then try again."
        );
      } else {
        showSuccessNotification(
          "Order placed",
          marketFields
            ? `${side === "buy" ? "Buying" : "Selling"} ${outcome}. It can take a few seconds to fill.${bookNote}`
            : `Your limit order for ${outcome} is on the book. Find it under Open orders.`
        );
        // the trade card (designer PR #7): "placed" while it can still rest on the book
        showTradeCard({ side, usd: expectedUsd, market: title, outcome, venue: "predictfun", filled: false });
      }

      // 8. RaptorX's fee on what filled (lib/tradeFee), from the address that traded: the wallet, or its Predict
      // account through the account's execute. A part still resting on the book isn't charged.
      const feeNotional =
        state.status === "FILLED" || (marketFields && filledPart > 0)
          ? expectedUsd * (state.filledFraction ?? 1)
          : !marketFields && state.status === "OPEN" && filledPart > 0
            ? expectedUsd * filledPart
            : 0;
      if (FEE && feeNotional > 0) {
        const fee = await payTradeFee({
          signer,
          chainId,
          gasToken: "BNB",
          token: PREDICT_FUN_ADDRESSES_BY_CHAIN_ID[chainId].USDT,
          decimals: 18,
          notionalUsd: feeNotional,
          from: tradingAddress,
          send: smartAccount
            ? (token, data) =>
                new Contract(smartAccount, PREDICT_FUN_KERNEL_EXECUTE_ABI, signer).execute(
                  PREDICT_FUN_KERNEL_EXEC_MODE,
                  encodePredictFunKernelExecution(token, data)
                )
            : undefined,
          waitForFundsMs: side === "sell" ? 20_000 : 0,
        });
        if (fee.status === "unpaid") showInfoNotification("RaptorX fee not paid", unpaidFeeText(fee));
      }
      setSize("");
      void refetchPositions();
      void refetchBscBalances();
    } catch (e: unknown) {
      if (e instanceof PredictFunTxPendingError) {
        showInfoNotification("Still confirming", e.message);
      } else {
        showErrorNotification("Trade failed", friendlyPredictFunError(e));
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [
    authenticated,
    privyReady,
    walletsReady,
    wallet,
    eoaAddress,
    signer,
    selectedTokenId,
    selectedOutcomeIndex,
    selected?.title,
    size,
    activeTab,
    isLimit,
    limitPrice01,
    priceDecimals,
    orderbook,
    marketId,
    marketTradable,
    marketResolved,
    ensureChainAndConfig,
    marketFlags,
    feeRateBps,
    availableAmount,
    positionsEnabled,
    balancesLoading,
    refetchPositions,
    refetchBscBalances,
    marketTitle,
    marketRaw?.title,
    marketRaw?.question,
  ]);

  const sizeNumber = parseUsdInput(size);
  const balancesReady = !positionsEnabled || !balancesLoading;
  const hasSpendableBalance = availableAmount > 0;
  const exceedsAvailable =
    Number.isFinite(sizeNumber) && sizeNumber > 0 && sizeNumber > availableAmount + 1e-9;

  const showDepositCta =
    marketTradable && isBuy && positionsEnabled && balancesReady && !hasSpendableBalance;

  const redeemShares = marketPosition?.shares ?? availableSellShares;
  const redeemPending =
    redeemLockKey != null && redeemedLockKeys.has(redeemLockKey);

  const primaryButtonDisabled = redeemMode
    ? isSubmitting ||
      isRedeemingPosition(redeemLockKey ?? "") ||
      !authenticated ||
      !signer ||
      redeemShares <= 0
    : showDepositCta
      ? isSubmitting
      : isSubmitting ||
        !authenticated ||
        !signer ||
        !selected ||
        !marketTradable ||
        !Number.isFinite(sizeNumber) ||
        sizeNumber <= 0 ||
        (isLimit && limitPrice01 == null) ||
        (positionsEnabled && !balancesReady) ||
        (positionsEnabled && balancesReady && !hasSpendableBalance) ||
        (positionsEnabled && balancesReady && exceedsAvailable);

  const primaryButtonLabel = redeemMode
    ? `Redeem ${selected?.title?.trim() || firstOutcomeLabel}`
    : redeemPending
      ? "Redeemed"
      : showDepositCta
        ? "Deposit USDT"
        : marketResolved && !marketTradable
          ? "Market closed"
          : `${activeTab === "buy" ? "Buy" : "Sell"} ${selected?.title ?? "—"}`;

  const handlePrimaryClick = () => {
    if (!authenticated) {
      setShowLoginModal(true);
      return;
    }
    if (redeemMode) {
      void handleRedeem();
      return;
    }
    if (showDepositCta) {
      setShowDepositModal(true);
      return;
    }
    void handleTrade();
  };

  const limitInputMaxDecimals = priceDecimals - 2;

  return (
    <div className="mk-ticket">
      <LoginModal isOpen={showLoginModal} onClose={() => setShowLoginModal(false)} />
      <DepositWithdrawModal
        isOpen={showDepositModal}
        onClose={() => {
          setShowDepositModal(false);
          if (positionsEnabled) {
            void refetchBscBalances();
            void refetchPositions();
          }
        }}
        defaultPlatform="predictfun"
      />

      {/* Mini market head */}
      <TicketHead imageUrl={symbolImageUrl} title={marketTitle ?? "Market"} />

      {marketResolved ? (
        <div className="mkb-notice" role="status">
          {redeemMode
            ? "This market has ended. Claim your winning shares for USDT."
            : redeemPending
              ? "Redeem submitted. Your position will update shortly."
              : marketPosition && marketPosition.shares > 0
                ? "This market has ended. No winning shares to redeem for this outcome."
                : "This market has ended. Trading is closed."}
        </div>
      ) : null}

      {/* Buy / Sell (or Redeem) and the sub-market picker */}
      <div className="mk-ticket__row">
        {redeemMode ? (
          <div className="rx-seg mk-side-seg" role="group" aria-label="Side">
            <span className="rx-seg__item is-active mkb-seg-static">Redeem</span>
          </div>
        ) : (
          <div className="rx-seg mk-side-seg" role="group" aria-label="Side">
            <button
              type="button"
              onClick={() => setActiveTab("buy")}
              disabled={!marketTradable}
              className={`rx-seg__item${activeTab === "buy" ? " is-active is-buy" : ""}`}
              aria-pressed={activeTab === "buy"}
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("sell")}
              disabled={!marketTradable}
              className={`rx-seg__item${activeTab === "sell" ? " is-active is-sell" : ""}`}
              aria-pressed={activeTab === "sell"}
            >
              Sell
            </button>
          </div>
        )}
        {subMarketOptions.length > 1 ? (
          <Select
            value={selectedSubMarketId ?? subMarketOptions[0]?.id ?? ""}
            onChange={(value) => onSubMarketIdChange?.(value)}
            options={subMarketSelectOptions}
            placeholder="Market"
            className="mk-select"
            searchable
            searchPlaceholder="Search outcomes..."
          />
        ) : null}
      </div>

      {/* Outcomes (Yes / No, Up / Down, …) */}
      <YesNoPair
        selected={selectedOutcomeKind}
        yesLabel={firstOutcomeLabel}
        noLabel={secondOutcomeLabel}
        yesPrice={formatPrice(displayYesPrice)}
        noPrice={formatPrice(displayNoPrice)}
        onSelect={handleOutcomeSelect}
      />

      {/* Order type (same control as the Limitless / Polymarket tickets) */}
      {!redeemMode && marketTradable ? (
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
      ) : null}

      {redeemMode ? (
        <div className="rx-well mk-win">
          <span className="mk-win__label">
            Redeemable position
            <span>Converts winning outcome tokens to USDT on BNB Chain.</span>
          </span>
          <span className="mk-win__value">
            {redeemShares.toFixed(4)} {marketPosition?.outcomeLabel ?? selected?.title ?? ""}
          </span>
        </div>
      ) : (
        <AmountField
          id={amountId}
          label={activeTab === "buy" ? "Amount" : "Size (shares)"}
          aside={
            activeTab === "buy" ? (
              <>
                Available: <b>${availableAmount.toFixed(2)}</b>
              </>
            ) : (
              <>
                Available: <b>{availableAmount.toFixed(2)}</b>{" "}
                {selected?.title?.trim() || firstOutcomeLabel}
              </>
            )
          }
          prefix={activeTab === "buy" ? "$" : undefined}
          value={size}
          onChange={setSize}
          placeholder={activeTab === "buy" ? "0" : "0.00"}
          disabled={!marketTradable}
          pcts={([25, 50, 75, 100] as const).map((pct) => ({
            label: pct === 100 ? "Max" : `${pct}%`,
            onClick: () => handleQuickPercent(pct),
            disabled: availableAmount <= 0 || !marketTradable,
          }))}
        />
      )}

      {!redeemMode && isLimit && marketTradable ? (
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
              inputMode="decimal"
              autoComplete="off"
              value={limitPrice}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9.]/g, "");
                const [whole = "", ...rest] = raw.split(".");
                const frac = rest.join("").slice(0, limitInputMaxDecimals);
                setLimitPrice(
                  limitInputMaxDecimals > 0 && raw.includes(".")
                    ? `${whole.slice(0, 2)}.${frac}`
                    : whole.slice(0, 2)
                );
              }}
              placeholder={priceDecimals === 3 ? "0.1-99.9" : "1-99"}
            />
            <span className="rx-num mk-amount__suf" aria-hidden="true">¢</span>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        disabled={primaryButtonDisabled}
        onClick={handlePrimaryClick}
        className="rx-btn rx-btn--primary rx-btn--l rx-btn--block mk-ticket__cta"
      >
        {isSubmitting || isRedeemingPosition(redeemLockKey ?? "")
          ? redeemMode
            ? "Redeeming…"
            : "Submitting…"
          : primaryButtonLabel}
      </button>
      <p className="mkb-foot">
        {redeemMode
          ? "Redeem is an on-chain transaction (BNB Chain). It needs a little BNB for the fee."
          : isLimit
            ? isBuy
              ? `Limit orders wait on the book until they fill or you cancel them. Minimum buy is $${MIN_BUY_USD.toFixed(2)} USDT.`
              : "Limit orders wait on the book until they fill or you cancel them. Minimum sell is 1 share."
            : isBuy
              ? `Market orders fill now, up to 2% from the shown price. Minimum buy is $${MIN_BUY_USD.toFixed(2)} USDT.`
              : "Market orders fill now, up to 2% from the shown price. Anything unfilled is cancelled."}
      </p>
      {!redeemMode && <TradeFeeNote side={isBuy ? "buy" : "sell"} />}
    </div>
  );
}
