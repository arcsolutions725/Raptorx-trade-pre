"use client";
/**
 * Sending ETH or a Base token out of the user's trading wallet.
 *
 *   const options = useWithdrawOptions(token);        // available, max, network fee
 *   const w = useWithdraw();
 *   const quote = await w.prepare({ token, amount, to });  // the exact transaction, checked here
 *   await w.send(quote);                              // signs in Privy, then confirms on Base
 *
 * The server prepares the transaction but never signs it. Before the user is asked to sign, the
 * browser checks that it sends exactly what was asked, to the address that was typed.
 */
import { useCallback, useRef, useState } from "react";
import { usePrivy, useSendTransaction } from "@privy-io/react-auth";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  isExpectedWithdrawal,
  type WithdrawConfirmResponse,
  type WithdrawOptions,
  type WithdrawQuote,
  type WithdrawRequest,
  type WithdrawalsPage,
} from "@/lib/contracts/withdraw";
import { isSampleData, tradingApi, TradingApiError } from "@/lib/trading/client";
import { isUserRejection } from "./useSwap";

export type WithdrawStep = "idle" | "preparing" | "signing" | "confirming" | "done" | "error";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useWithdrawOptions(token: string, opts: { wallet?: string | null; enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useQuery<WithdrawOptions, TradingApiError>({
    queryKey: ["trading", "withdraw-options", opts.wallet?.toLowerCase() ?? null, token.toLowerCase()],
    queryFn: () => tradingApi.withdrawOptions({ token }),
    enabled: ready && authenticated && (opts.enabled ?? true),
    refetchInterval: 20_000,
    retry: (count, err) => count < 1 && err.status >= 500,
  });
}

export function useWithdraw() {
  const { sendTransaction } = useSendTransaction();
  const qc = useQueryClient();
  const [step, setStep] = useState<WithdrawStep>("idle");
  const [error, setError] = useState<TradingApiError | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [result, setResult] = useState<WithdrawConfirmResponse | null>(null);
  const running = useRef(false);

  const reset = useCallback(() => {
    setStep("idle");
    setError(null);
    setTxHash(null);
    setResult(null);
  }, []);

  /** The exact transaction to sign, or null (see `error`). */
  const prepare = useCallback(async (request: WithdrawRequest): Promise<WithdrawQuote | null> => {
    if (running.current) return null;
    running.current = true;
    setError(null);
    setStep("preparing");
    try {
      const quote = await tradingApi.prepareWithdrawal(request);
      if (!isExpectedWithdrawal(request, quote)) {
        throw new TradingApiError(422, { error: "This withdrawal doesn't look right, so it wasn't prepared.", code: "TX_MISMATCH" });
      }
      setStep("idle");
      return quote;
    } catch (err) {
      setError(err instanceof TradingApiError ? err : new TradingApiError(500, {}));
      setStep("error");
      return null;
    } finally {
      running.current = false;
    }
  }, []);

  /** Signs and sends a prepared withdrawal. `cancelled`: the user closed the wallet window. */
  const send = useCallback(
    async (request: WithdrawRequest, quote: WithdrawQuote): Promise<"sent" | "cancelled" | "failed"> => {
      if (running.current) return "failed";
      running.current = true;
      setError(null);
      setResult(null);
      setTxHash(null);
      let hash: `0x${string}` | null = null;
      try {
        if (!isExpectedWithdrawal(request, quote)) {
          throw new TradingApiError(422, { error: "This withdrawal doesn't look right, so it wasn't sent.", code: "TX_MISMATCH" });
        }
        if (isSampleData()) {
          throw new TradingApiError(409, { error: "This site shows sample data, so nothing was sent.", code: "FORBIDDEN" });
        }
        setStep("signing");
        const tx = quote.transaction;
        const sent = await sendTransaction(
          {
            to: tx.to,
            data: tx.data,
            value: BigInt(tx.value),
            chainId: tx.chainId,
            ...(tx.gas ? { gasLimit: BigInt(tx.gas) } : {}),
            maxFeePerGas: BigInt(tx.maxFeePerGas),
            maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
          },
          {
            address: quote.from,
            uiOptions: {
              description: `Withdraw ${quote.amount.amount} ${quote.token.symbol} to ${quote.to.slice(0, 6)}…${quote.to.slice(-4)} on Base`,
              buttonText: "Send",
            },
          },
        );
        hash = sent.hash;
        setTxHash(hash);
        setStep("confirming");
      } catch (err) {
        if (!(err instanceof TradingApiError) && isUserRejection(err)) {
          setStep("idle");
          return "cancelled";
        }
        setError(err instanceof TradingApiError ? err : new TradingApiError(500, { error: "The withdrawal didn't go through. Check your balance before trying again." }));
        setStep("error");
        return "failed";
      } finally {
        running.current = false;
      }

      // It is on its way: whatever happens below, the money has left (or will). The reconcile job
      // records it even if this page is closed.
      void (async () => {
        let res: WithdrawConfirmResponse | null = null;
        for (let i = 0; i < 60; i++) {
          try {
            res = await tradingApi.confirmWithdrawal({ withdrawalId: quote.withdrawalId, txHash: hash! });
            if (res.status !== "pending") break;
          } catch (err) {
            if (err instanceof TradingApiError && err.status > 0 && err.status < 500 && err.status !== 429) break;
          }
          await sleep(2_000);
        }
        setResult(res);
        setStep("done");
        void qc.invalidateQueries({ queryKey: ["trading"] });
      })();
      return "sent";
    },
    [sendTransaction, qc],
  );

  return { step, error, txHash, result, prepare, send, reset };
}

/** The user's sent withdrawals, newest first. */
export function useWithdrawals(opts: { enabled?: boolean } = {}) {
  const { ready, authenticated } = usePrivy();
  return useInfiniteQuery<WithdrawalsPage, TradingApiError>({
    queryKey: ["trading", "withdrawals"],
    queryFn: ({ pageParam }) => tradingApi.withdrawals(pageParam ? { cursor: pageParam as string } : {}),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: ready && authenticated && (opts.enabled ?? true),
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.withdrawals.some((w) => w.status === "pending")) ? 6_000 : false,
    retry: (count, err) => count < 1 && err.status >= 500,
  });
}
