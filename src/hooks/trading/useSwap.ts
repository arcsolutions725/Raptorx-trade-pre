"use client";
/**
 * Buy/Sell through 0x on Base, with the user's active Privy wallet.
 *
 *   const swap = useSwap({ side: "buy", token, payToken: PAY_TOKENS.ETH.address, amount, slippageBps });
 *   swap.price        // live indicative price (refreshes every PRICE_REFRESH_SECONDS)
 *   await swap.execute()  // quote -> (exact approval) -> sign in Privy -> confirm on-chain
 *   swap.step         // "idle" | "quoting" | "approving" | "signing" | "confirming" | "done" | "error"
 *
 * `amount` is what the wallet spends, in base units (use viem parseUnits with
 * the sell token's decimals). Leave slippageBps undefined for "Auto" (1%).
 *
 * Before asking the user to sign, the browser re-checks what the server sent:
 * Base chain, the swap goes to the 0x AllowanceHolder with the expected ETH
 * value, and an approval is exactly `approve(AllowanceHolder, amount)` on the
 * token being sold. Then it signs and sends straight away, without Privy's "Approve transaction"
 * window (owner, 2026-12-04): the Buy/Sell button is the confirmation. Withdrawals keep the window.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePrivy, useSendTransaction } from "@privy-io/react-auth";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { decodeFunctionData, erc20Abi } from "viem";
import {
  ALLOWANCE_HOLDER_ADDRESS,
  BASE_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  PRICE_REFRESH_SECONDS,
  type EvmTransaction,
  type SwapConfirmResponse,
  type SwapPrice,
  type SwapQuote,
  type SwapRequest,
  type Trade,
  type TradesPage,
  type PositionDetail,
} from "@/lib/contracts/trading";
import { isSampleData, tradingApi, TradingApiError } from "@/lib/trading/client";
import { showTradeCard } from "@/lib/tradeCard";

export type SwapStep = "idle" | "quoting" | "approving" | "signing" | "confirming" | "done" | "error";

export interface SwapInput {
  side: "buy" | "sell";
  token: string;
  payToken: string;
  /** Base units of what the wallet spends; null/"" while the user hasn't typed. */
  amount: string | null;
  slippageBps?: number;
}

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Privy signs without its own confirmation window; assertSwapTx and assertApprovalTx still check every transaction first. */
const NO_WALLET_WINDOW = { showWalletUIs: false } as const;

/** Throws unless the swap transaction is exactly what a 0x quote should be. */
function assertSwapTx(q: SwapQuote, tx: EvmTransaction) {
  const expectedValue = same(q.sellToken.address, NATIVE_ETH_ADDRESS) ? q.sellAmount.raw : "0";
  if (tx.chainId !== BASE_CHAIN_ID || !same(tx.to, ALLOWANCE_HOLDER_ADDRESS) || tx.value !== expectedValue) {
    throw new TradingApiError(422, { error: "This swap doesn't look right, so it wasn't sent.", code: "TX_MISMATCH" });
  }
}

/** Throws unless the approval is approve(AllowanceHolder, exact amount) on the sell token. */
function assertApprovalTx(q: SwapQuote, tx: EvmTransaction) {
  let ok = tx.chainId === BASE_CHAIN_ID && same(tx.to, q.sellToken.address) && tx.value === "0";
  if (ok) {
    try {
      const d = decodeFunctionData({ abi: erc20Abi, data: tx.data });
      ok = d.functionName === "approve" && same(d.args[0] as string, ALLOWANCE_HOLDER_ADDRESS) && String(d.args[1]) === q.sellAmount.raw;
    } catch {
      ok = false;
    }
  }
  if (!ok) throw new TradingApiError(422, { error: "This approval doesn't look right, so it wasn't sent.", code: "TX_MISMATCH" });
}

/** The user closed or declined the wallet window. */
export function isUserRejection(err: unknown): boolean {
  if ((err as { code?: unknown } | null)?.code === 4001) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /reject|denied|cancel|closed|exited/i.test(msg);
}

export function useSwap(input: SwapInput, opts: { enabled?: boolean } = {}) {
  const { sendTransaction } = useSendTransaction();
  const qc = useQueryClient();
  const [step, setStep] = useState<SwapStep>("idle");
  const [error, setError] = useState<TradingApiError | null>(null);
  const [result, setResult] = useState<SwapConfirmResponse | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const running = useRef(false);

  const req: SwapRequest | null =
    input.amount && /^[1-9][0-9]*$/.test(input.amount)
      ? { side: input.side, token: input.token, payToken: input.payToken, amount: input.amount, slippageBps: input.slippageBps }
      : null;
  const debounced = useDebounced(req, 400);
  // The price answers `debounced`: current only once typing has settled.
  const settled = JSON.stringify(req) === JSON.stringify(debounced);
  const busy = step !== "idle" && step !== "done" && step !== "error";

  const priceQuery = useQuery<SwapPrice, TradingApiError>({
    queryKey: ["trading", "price", debounced],
    queryFn: () => tradingApi.price(debounced!),
    enabled: (opts.enabled ?? true) && !!debounced && !busy,
    refetchInterval: PRICE_REFRESH_SECONDS * 1000,
    retry: (count, err) => count < 1 && err.status >= 500,
  });

  const reset = useCallback(() => {
    setStep("idle");
    setError(null);
    setResult(null);
    setTxHash(null);
  }, []);

  /** Runs the whole trade. Resolves with the confirm result, or null if cancelled/failed (see `error`). */
  const execute = useCallback(async (): Promise<SwapConfirmResponse | null> => {
    if (!req || running.current) return null;
    running.current = true;
    setError(null);
    setResult(null);
    setTxHash(null);
    try {
      // 1. Firm quote (and, if needed, the exact approval first).
      setStep("quoting");
      let quote = await tradingApi.quote(req);
      if (isSampleData()) {
        throw new TradingApiError(409, { error: "This site shows sample data, so nothing was sent.", code: "FORBIDDEN" });
      }
      if (quote.approvalTransaction) {
        assertApprovalTx(quote, quote.approvalTransaction);
        setStep("approving");
        const a = quote.approvalTransaction;
        const { hash } = await sendTransaction(
          { to: a.to, data: a.data, value: BigInt(a.value), chainId: a.chainId },
          { address: quote.taker, uiOptions: NO_WALLET_WINDOW },
        );
        setStep("quoting");
        // The server waits for the approval; retry while it's still confirming, or while the quote still asks
        // for the approval (0x hadn't seen it yet): one tap is one trade, never "try again" (owner, 2026-12-04).
        for (let i = 0; ; i++) {
          try {
            quote = await tradingApi.quote({ ...req, approvalTxHash: hash });
            if (quote.transaction || i >= 5) break;
          } catch (err) {
            if (i >= 5 || !(err instanceof TradingApiError) || err.code !== "UPSTREAM_UNAVAILABLE") throw err;
          }
          await sleep(2_000);
        }
      }
      const tx = quote.transaction;
      if (!tx) throw new TradingApiError(409, { error: "The approval hasn't gone through yet. Try again.", code: "UPSTREAM_UNAVAILABLE" });
      assertSwapTx(quote, tx);

      // 2. Sign and send with the active wallet.
      setStep("signing");
      const { hash } = await sendTransaction(
        { to: tx.to, data: tx.data, value: BigInt(tx.value), chainId: tx.chainId, ...(tx.gas ? { gasLimit: BigInt(tx.gas) } : {}) },
        { address: quote.taker, uiOptions: NO_WALLET_WINDOW },
      );
      setTxHash(hash);

      // 3. The server reads the transaction on Base and records the trade.
      setStep("confirming");
      let res: SwapConfirmResponse | null = null;
      for (let i = 0; i < 60; i++) {
        try {
          res = await tradingApi.confirm({ quoteId: quote.quoteId, txHash: hash });
          if (res.status !== "pending") break;
        } catch (err) {
          if (err instanceof TradingApiError && err.status > 0 && err.status < 500 && err.status !== 429) throw err;
        }
        await sleep(2_000);
      }
      if (!res) throw new TradingApiError(504, { error: "Still confirming. Check your history shortly.", code: "UPSTREAM_UNAVAILABLE" });
      setResult(res);
      setStep(res.status === "failed" ? "error" : "done");
      if (res.status === "failed") {
        setError(new TradingApiError(422, { error: res.failureReason ?? "The swap didn't go through.", code: "TX_MISMATCH" }));
      }
      // the trade card (designer PR #7): only for a swap the server recorded on Base.
      // A sell also carries the average buy price from before this trade, so the card can offer the PNL card.
      if (res.status === "confirmed" && res.trade) {
        const t = res.trade;
        let buyPrice: number | null = null;
        if (t.side === "sell") {
          const cached = qc.getQueryData<PositionDetail>(["trading", "position", t.token.address.toLowerCase()]);
          buyPrice = cached?.position.avgEntryPriceUsd ?? null;
          if (buyPrice == null) {
            try {
              buyPrice = (await tradingApi.position(t.token.address)).position.avgEntryPriceUsd;
            } catch {
              buyPrice = null;
            }
          }
        }
        showTradeCard({
          side: t.side,
          sym: t.token.symbol,
          address: t.token.address,
          logo: t.token.logoUrl,
          usd: t.valueUsd ?? 0,
          qty: t.tokenAmount.amount,
          price: t.priceUsd,
          buyPrice,
        });
      }
      void qc.invalidateQueries({ queryKey: ["trading"] });
      return res;
    } catch (err) {
      if (isUserRejection(err)) {
        setStep("idle");
        return null;
      }
      setError(err instanceof TradingApiError ? err : new TradingApiError(500, { error: "Something went wrong. Please try again.", code: "INTERNAL" }));
      setStep("error");
      return null;
    } finally {
      running.current = false;
    }
    // req is rebuilt each render from input; depend on its fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.side, input.token, input.payToken, input.amount, input.slippageBps, sendTransaction, qc]);

  return {
    /** For exactly the current input; null while the user is typing or it's loading. */
    price: settled ? (priceQuery.data ?? null) : null,
    priceLoading: priceQuery.isFetching,
    priceError: settled ? (priceQuery.error ?? null) : null,
    step,
    busy,
    error,
    /** The recorded trade once confirmed (or failed). */
    trade: (result?.trade ?? null) as Trade | null,
    result,
    txHash,
    execute,
    reset,
  };
}

/** The Buy/Sell history page by page (optionally for one token), newest first. */
export function useTradeHistory(token?: string, opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useInfiniteQuery<TradesPage, TradingApiError>({
    queryKey: ["trading", "trades", "pages", token?.toLowerCase() ?? "all"],
    queryFn: ({ pageParam }) =>
      tradingApi.trades({ ...(token ? { token } : {}), ...(pageParam ? { cursor: pageParam as string } : {}) }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: ready && authenticated && (opts.enabled ?? true),
    // A trade still confirming settles in seconds: look again until it has.
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.trades.some((t) => t.status === "pending")) ? 6_000 : false),
    retry: (count, err) => count < 1 && err.status >= 500,
  });
}

/** The user's latest Buy/Sells (optionally for one token), newest first. */
export function useTrades(token?: string) {
  return useQuery({
    queryKey: ["trading", "trades", token?.toLowerCase() ?? "all"],
    queryFn: () => tradingApi.trades(token ? { token } : {}),
  });
}
