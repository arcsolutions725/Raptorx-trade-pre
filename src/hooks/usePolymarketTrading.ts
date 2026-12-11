"use client";

import { useCallback, useContext, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddress, parseUnits } from "viem";
import { TradingContext } from "@/providers/TradingProvder";
import { orderRejectionMessage, polymarketErrorMessage } from "@/lib/polymarket/errors";
import { POLYMARKET_MIN_DEPOSIT_USD, PUSD_ADDRESS, PUSD_DECIMALS, polymarketBuilderCode } from "@/lib/polymarket/config";

/**
 * Polymarket orders, cancels, redeems and withdrawals on @polymarket/client. Every action opens the trading
 * session first when it isn't open yet (TradingProvider ensureSession), so the first click does the setup and
 * the action itself; there is no separate setup step.
 */

export type PolymarketOrderInput = {
  /** The outcome's CLOB token id (Gamma `clobTokenIds`; for V2 markets the same value is the position id). */
  assetId: string;
  side: "BUY" | "SELL";
  type: "market" | "limit";
  /** Market buy: dollars to spend, fees included. */
  usd?: number;
  /** Sells, and limit buys: shares. */
  shares?: number;
  /** Limit orders: price per share, 0.01 to 0.99. */
  price?: number;
};

export type PolymarketOrderResult = {
  orderId: string;
  /** matched: filled now (fully or partly); live: resting on the book; delayed: queued by the market's delay. */
  status: "matched" | "live" | "delayed";
  /** Filled now: dollars spent (buy) or received (sell), and shares bought or sold. 0 when nothing matched yet. */
  filledUsd: number;
  filledShares: number;
};

const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

/** Queries every Polymarket screen reads after a trade. */
function invalidateAfterTrade(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ["polymarket-open-orders", "polymarket-positions", "polymarket-pusd-balance", "polymarket-wallet-trades"]) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
}

function useCtx() {
  const ctx = useContext(TradingContext);
  return ctx;
}

async function sessionOrThrow(ctx: ReturnType<typeof useCtx>) {
  if (!ctx) throw new Error("Trading isn't available on this page.");
  const s = await ctx.ensureSession();
  if (!s) throw new Error("Connect your wallet first.");
  return s;
}

export function usePolymarketOrders() {
  const ctx = useCtx();
  const qc = useQueryClient();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const placeOrder = useCallback(
    async (input: PolymarketOrderInput): Promise<PolymarketOrderResult> => {
      setIsSubmitting(true);
      try {
        const { client } = await sessionOrThrow(ctx);
        const { OrderSide, OrderType } = await import("@polymarket/client");
        const builderCode = polymarketBuilderCode();
        const side = input.side === "BUY" ? OrderSide.BUY : OrderSide.SELL;

        let r;
        if (input.type === "market" && input.side === "BUY") {
          const usd = floor2(input.usd ?? 0);
          if (!(usd > 0)) throw new Error("Enter an amount.");
          // the worst price the whole amount would cross right now: the order fills at that price or better
          const maxPrice = await client.estimateMarketPrice({ assetId: input.assetId, side: OrderSide.BUY, amount: usd, orderType: OrderType.FAK });
          r = await client.placeMarketOrder({
            assetId: input.assetId,
            side: OrderSide.BUY,
            amount: usd.toFixed(2),
            maxSpend: usd.toFixed(2), // fees come out of the amount, so Max never asks for more than the balance
            maxPrice,
            orderType: OrderType.FAK,
            builderCode,
          });
        } else if (input.type === "market") {
          const shares = floor2(input.shares ?? 0);
          if (!(shares > 0)) throw new Error("Enter how many shares to sell.");
          const minPrice = await client.estimateMarketPrice({ assetId: input.assetId, side: OrderSide.SELL, shares, orderType: OrderType.FAK });
          r = await client.placeMarketOrder({
            assetId: input.assetId,
            side: OrderSide.SELL,
            shares: shares.toFixed(2),
            minPrice,
            orderType: OrderType.FAK,
            builderCode,
          });
        } else {
          const price = input.price ?? 0;
          const shares = floor2(input.shares ?? 0);
          if (!(price > 0 && price < 1)) throw new Error("Limit price must be between 1¢ and 99¢.");
          if (!(shares > 0)) throw new Error("Enter a size.");
          r = await client.placeLimitOrder({ assetId: input.assetId, side, price: price.toFixed(2), size: shares.toFixed(2), builderCode });
        }

        if (!r.ok) throw new Error(orderRejectionMessage(r.code, r.message));
        invalidateAfterTrade(qc);
        const making = Number(r.makingAmount) || 0;
        const taking = Number(r.takingAmount) || 0;
        // BUY gives dollars and takes shares; SELL gives shares and takes dollars
        return {
          orderId: r.orderId,
          status: r.status as PolymarketOrderResult["status"],
          filledUsd: input.side === "BUY" ? making : taking,
          filledShares: input.side === "BUY" ? taking : making,
        };
      } catch (e) {
        console.error("[polymarket] order:", e);
        throw new Error(polymarketErrorMessage(e, "Order failed. Try again."));
      } finally {
        setIsSubmitting(false);
      }
    },
    [ctx, qc],
  );

  const cancelOrder = useCallback(
    async (orderId: string) => {
      setIsSubmitting(true);
      try {
        const { client } = await sessionOrThrow(ctx);
        const res = await client.cancelOrder({ orderId });
        const reason = (res.notCanceled as Record<string, string>)[orderId];
        if (reason) throw new Error(reason);
        void qc.invalidateQueries({ queryKey: ["polymarket-open-orders"] });
      } catch (e) {
        console.error("[polymarket] cancel:", e);
        throw new Error(polymarketErrorMessage(e, "Couldn't cancel the order. Try again."));
      } finally {
        setIsSubmitting(false);
      }
    },
    [ctx, qc],
  );

  return { placeOrder, cancelOrder, isSubmitting };
}

/** A resting order, in the fields My orders shows. */
export type PolymarketOpenOrder = {
  id: string;
  market: string;
  assetId: string;
  side: "BUY" | "SELL";
  outcome: string;
  price: string;
  originalSize: string;
  sizeMatched: string;
  /** unix seconds */
  createdAt: number;
};

/**
 * The account's resting orders (CLOB, needs the session). Opens the session silently when this device holds
 * the API keys; otherwise `needsSignIn` is true and the list waits for a click (`signIn`).
 */
export function usePolymarketOpenOrders(enabled: boolean) {
  const ctx = useCtx();
  const session = ctx?.session ?? null;
  const wallet = ctx?.walletAddress;
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const q = useQuery({
    queryKey: ["polymarket-open-orders", wallet?.toLowerCase(), !!session],
    enabled: enabled && !!ctx && !!wallet,
    staleTime: 5_000,
    refetchInterval: enabled ? 10_000 : false,
    queryFn: async (): Promise<PolymarketOpenOrder[]> => {
      const s = session ?? (await ctx!.ensureSession({ silent: true }).catch(() => null));
      if (!s) {
        setNeedsSignIn(true);
        return [];
      }
      setNeedsSignIn(false);
      const out: PolymarketOpenOrder[] = [];
      let pages = 0;
      for await (const page of s.client.listOpenOrders()) {
        for (const o of page.items) {
          out.push({
            id: o.id,
            market: o.conditionId,
            assetId: o.assetId,
            side: String(o.side).toUpperCase() === "SELL" ? "SELL" : "BUY",
            outcome: o.outcome,
            price: o.price,
            originalSize: o.originalSize,
            sizeMatched: o.sizeMatched,
            createdAt: Math.floor(new Date(o.createdAt).getTime() / 1000) || 0,
          });
        }
        if (++pages >= 5) break;
      }
      return out;
    },
  });

  const signIn = useCallback(async () => {
    if (!ctx) return;
    await ctx.ensureSession();
    setNeedsSignIn(false);
    void q.refetch();
  }, [ctx, q]);

  return { ...q, needsSignIn: needsSignIn && !session, signIn };
}

/** Claim a resolved market's winnings into the Polymarket wallet (one gasless transaction). */
export function usePolymarketRedeem() {
  const ctx = useCtx();
  const qc = useQueryClient();
  const [isRedeeming, setIsRedeeming] = useState(false);

  const redeem = useCallback(
    async (conditionId: string) => {
      setIsRedeeming(true);
      try {
        const { client } = await sessionOrThrow(ctx);
        const handle = await client.redeemPositions({ conditionId });
        await handle.wait();
        invalidateAfterTrade(qc);
      } catch (e) {
        console.error("[polymarket] redeem:", e);
        throw new Error(polymarketErrorMessage(e, "Couldn't claim. Try again."));
      } finally {
        setIsRedeeming(false);
      }
    },
    [ctx, qc],
  );

  return { redeem, isRedeeming };
}

/**
 * Withdraw Polymarket cash (pUSD) as USDC on Base: a one-time bridge address from Polymarket (our
 * /api/polymarket/withdraw, made only now as the docs ask), then a gasless pUSD transfer to it. Arrives in
 * about a minute.
 */
export function usePolymarketWithdraw() {
  const ctx = useCtx();
  const qc = useQueryClient();
  const [isWithdrawing, setIsWithdrawing] = useState(false);

  const withdraw = useCallback(
    async (amount: string, recipient: string) => {
      setIsWithdrawing(true);
      try {
        const to = recipient.trim();
        if (!isAddress(to)) throw new Error("Enter a valid Base address (0x…).");
        const units = parseUnits(amount.trim() || "0", PUSD_DECIMALS);
        if (units < parseUnits(String(POLYMARKET_MIN_DEPOSIT_USD), PUSD_DECIMALS)) {
          throw new Error(`The minimum withdrawal is $${POLYMARKET_MIN_DEPOSIT_USD}.`);
        }
        const { client } = await sessionOrThrow(ctx);
        const res = await fetch("/api/polymarket/withdraw", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: client.account.wallet, recipient: to }),
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as { bridgeAddress?: string; error?: string };
        if (!res.ok || !data.bridgeAddress || !isAddress(data.bridgeAddress)) {
          throw new Error(data.error || "Couldn't start the withdrawal with Polymarket. Try again.");
        }
        const handle = await client.transferErc20({ tokenAddress: PUSD_ADDRESS, recipientAddress: data.bridgeAddress, amount: units });
        await handle.wait();
        void qc.invalidateQueries({ queryKey: ["polymarket-pusd-balance"] });
      } catch (e) {
        console.error("[polymarket] withdraw:", e);
        throw new Error(polymarketErrorMessage(e, "Withdrawal failed. Try again."));
      } finally {
        setIsWithdrawing(false);
      }
    },
    [ctx, qc],
  );

  return { withdraw, isWithdrawing };
}
