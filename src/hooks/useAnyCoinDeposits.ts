"use client";
/**
 * Any-coin deposits in the browser (contract: src/lib/contracts/anyDeposit.ts).
 *
 * Coins sent to the user's RaptorX address on another EVM network sit in
 * their own wallet there. While they are signed in, AnyCoinDepositRunner
 * (mounted once, in the root layout) finds them and converts each one, one at a
 * time, into ETH on Base at the same address:
 *   fresh balance on chain -> server quote (Relay, fee included) -> the same
 *   checks as the server -> exact approval if needed -> deposit -> follow Relay
 *   until the ETH has arrived.
 * Signing is silent (no Privy window), like Buy/Sell: the user asked for the
 * conversion by sending the coin, and assertConvertQuote checks every
 * transaction first. Gas is paid by Privy where `sponsored`, else by the
 * wallet's own coin on that network.
 *
 * Only the RaptorX wallet (a Privy embedded wallet) is used: an outside wallet
 * would need a window for every transaction.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePrivy, useSendTransaction, useWallets } from "@privy-io/react-auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createPublicClient, encodeFunctionData, erc20Abi, fallback, formatUnits, http, type PublicClient } from "viem";
import {
  MAX_DEPOSIT_GAS,
  assertConvertQuote,
  type AnyDepositHolding,
  type AnyDepositState,
  type ConvertStatus,
  type ConvertTx,
} from "@/lib/contracts/anyDeposit";
import { originChain, type OriginChain } from "@/lib/anyDeposit/chains";
import { convertibleAmount } from "@/lib/anyDeposit/holdings";
import { smallDepositMessage, smallDepositsToTell } from "@/lib/anyDeposit/smallNotice";
import { tradingApi, TradingApiError } from "@/lib/trading/client";
import { tradingKeys } from "@/hooks/trading/useTradingWallet";
import {
  showErrorNotification,
  showInfoNotification,
  showSuccessNotification,
  showWarningNotification,
} from "@/components/ui/notification";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------------- shared state ---------------- */

export const anyDepositKey = (privyId: string | null | undefined) => ["any-deposit", privyId ?? null] as const;

/**
 * Coins found on other networks and the latest conversions. `fast` while the
 * Deposit popup shows them (every 20 s); otherwise every 5 minutes and on focus.
 */
export function useAnyDepositState(opts: { enabled?: boolean; fast?: boolean } = {}) {
  const { ready, authenticated, user } = usePrivy();
  return useQuery<AnyDepositState, TradingApiError>({
    queryKey: anyDepositKey(user?.id),
    queryFn: () => tradingApi.anyDeposits(),
    enabled: ready && authenticated && !!user && (opts.enabled ?? true),
    refetchInterval: opts.fast ? 20_000 : 5 * 60_000,
    refetchOnWindowFocus: true,
    // each read checks 15 networks (Alchemy compute units): switching tabs back and forth mustn't re-read every time
    staleTime: opts.fast ? 15_000 : 2 * 60_000,
    retry: (n, e) => n < 1 && e.status >= 500,
  });
}

export type ConvertStep = "checking" | "approving" | "sending" | "arriving";
export interface ConvertProgress {
  chainId: number;
  token: string | null;
  label: string;
  step: ConvertStep;
}

let progress: ConvertProgress | null = null;
const listeners = new Set<() => void>();
function setProgress(p: ConvertProgress | null) {
  progress = p;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The conversion running in this tab right now, for the Deposit popup. */
export function useAnyDepositProgress(): ConvertProgress | null {
  return useSyncExternalStore(subscribe, () => progress, () => null);
}

/* ---------------- helpers ---------------- */

export function fmtCoin(raw: string | bigint, decimals: number): string {
  const n = Number(formatUnits(BigInt(raw), decimals));
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 2 : n >= 1 ? 4 : 6 });
}

const clients = new Map<number, PublicClient>();
function clientFor(chain: OriginChain): PublicClient {
  let c = clients.get(chain.id);
  if (!c) {
    c = createPublicClient({ chain: chain.viem, transport: fallback(chain.rpcs.map((u) => http(u, { timeout: 10_000 }))) }) as PublicClient;
    clients.set(chain.id, c);
  }
  return c;
}

/** A coin that just failed here waits before the next try (the server keeps its own, longer, cool-downs). */
const backoff = new Map<string, number>();
const coinKey = (h: { chainId: number; token: string | null }) => `${h.chainId}:${h.token ?? "native"}`;
function waitBeforeRetry(h: AnyDepositHolding, ms: number) {
  backoff.set(coinKey(h), Date.now() + ms);
}
const mayTry = (h: AnyDepositHolding) => (backoff.get(coinKey(h)) ?? 0) <= Date.now();

/** Runs `fn` in one tab at a time (Web Locks); other tabs skip. */
async function inOneTab(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks?.request) return fn();
  await locks.request("rx-any-coin-deposit", { ifAvailable: true }, async (lock) => {
    if (lock) await fn();
  });
}

const errText = (e: unknown) => String((e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? e ?? "");
const isGasError = (e: unknown) => /insufficient funds|gas|sponsor|paymaster|fee/i.test(errText(e));

type Send = ReturnType<typeof useSendTransaction>["sendTransaction"];

/**
 * The deposit's gas limit: the higher of Relay's (in the quote) and our own estimate + 30%, at most
 * MAX_DEPOSIT_GAS. Left to the wallet only when neither is known. The wallet's own estimate left a CAKE swap
 * on BNB Chain 1.3% short and it failed out of gas (591,524; Relay had said 730,472) on 2026-12-15.
 */
async function depositGasLimit(client: PublicClient, wallet: `0x${string}`, tx: ConvertTx): Promise<bigint | undefined> {
  const relay = tx.gas ? BigInt(tx.gas) : BigInt(0);
  const est = await client
    .estimateGas({ account: wallet, to: tx.to, data: tx.data, value: BigInt(tx.value) })
    .catch(() => null);
  const ours = est ? (est * BigInt(13)) / BigInt(10) : BigInt(0);
  let limit = relay > ours ? relay : ours;
  if (limit > BigInt(MAX_DEPOSIT_GAS)) limit = BigInt(MAX_DEPOSIT_GAS);
  return limit > BigInt(0) ? limit : undefined;
}

/* ---------------- one conversion ---------------- */

/** Networks whose "gas isn't covered" message was shown in this tab: once is enough (it retries every 30 minutes). */
const toldGas = new Set<number>();

/** `signer`: the wallet's address exactly as Privy lists it (for `sendTransaction`). */
async function convertOne(
  h: AnyDepositHolding,
  wallet: `0x${string}`,
  signer: string,
  minUsd: number,
  send: Send,
  /** "Try now": the server skips the wait after the coin's failed try. */
  retry = false,
): Promise<"done" | "skipped"> {
  const chain = originChain(h.chainId);
  if (!chain) return "skipped";
  const client = clientFor(chain);
  const base = { chainId: h.chainId, token: h.token };
  setProgress({ ...base, label: `${fmtCoin(h.amount, h.decimals)} ${h.symbol} from ${h.chainName}`, step: "checking" });

  // 1. the balance on chain now (the server's read can be a little behind)
  const balance = h.token
    ? await client.readContract({ address: h.token, abi: erc20Abi, functionName: "balanceOf", args: [wallet] })
    : await client.getBalance({ address: wallet });
  const amount = convertibleAmount(balance, h.token === null, chain.sponsored ? undefined : chain.gasReserve);
  const usd = h.usd !== null && BigInt(h.amount) > BigInt(0) ? (h.usd * Number(amount)) / Number(BigInt(h.amount)) : null;
  if (amount <= BigInt(0) || usd === null || usd < minUsd * 0.9) {
    waitBeforeRetry(h, 3 * 60_000);
    return "skipped";
  }
  const label = `${fmtCoin(amount, h.decimals)} ${h.symbol} from ${h.chainName}`;
  setProgress({ ...base, label, step: "checking" });

  // 2. the server's quote, checked again here before anything is signed
  const q = await tradingApi.anyDepositQuote({
    chainId: h.chainId,
    token: h.token,
    amount: amount.toString(),
    ...(retry ? { retry: true } : {}),
  });
  assertConvertQuote(q, wallet);
  showInfoNotification("Converting your deposit", `${label} → ETH on Base. Fee $${q.feeUsd.toFixed(2)}.`);
  const opts = { address: signer, sponsor: q.sponsored, uiOptions: { showWalletUIs: false } } as const;
  // once the deposit is handed to the wallet it may be out even if the wallet then errors: Relay's status decides
  let depositHandedOver = false;

  try {
    // 3. the exact approval (built here, never taken from the quote), unless the allowance already covers it
    if (q.approval) {
      const { token, spender } = q.approval;
      const need = BigInt(q.amount);
      const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [wallet, spender] });
      if (allowance < need) {
        setProgress({ ...base, label, step: "approving" });
        if (allowance > BigInt(0)) {
          // some coins (USDT on Ethereum) refuse to change an allowance that isn't 0
          await send(
            { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, BigInt(0)] }), value: BigInt(0), chainId: q.chainId },
            opts,
          );
        }
        await send(
          { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, need] }), value: BigInt(0), chainId: q.chainId },
          opts,
        );
        for (let i = 0; ; i++) {
          const now = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [wallet, spender] }).catch(() => BigInt(0));
          if (now >= need) break;
          if (i >= 45) throw new Error("The approval didn't confirm in time.");
          await sleep(2_000);
        }
      }
    }

    // 4. the deposit into Relay, with gas to spare
    setProgress({ ...base, label, step: "sending" });
    const gasLimit = await depositGasLimit(client, wallet, q.deposit);
    depositHandedOver = true;
    const { hash } = await send(
      { to: q.deposit.to, data: q.deposit.data, value: BigInt(q.deposit.value), chainId: q.chainId, ...(gasLimit ? { gasLimit } : {}) },
      opts,
    );
    setProgress({ ...base, label, step: "arriving" });

    // a deposit that failed on the network never reaches Relay: say so now, not "Converting" for hours
    const receipt = /^0x[0-9a-fA-F]{64}$/.test(hash)
      ? await client.waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 120_000 }).catch(() => null)
      : null;
    if (receipt?.status === "reverted") {
      // the server reads the same receipt and ends the conversion (it's tried again after a short wait)
      await tradingApi.anyDepositStatus({ id: q.id, txHash: hash }).catch(() => undefined);
      showErrorNotification(
        "Deposit not converted",
        `${label}: the transaction failed on ${h.chainName}, so the coin stayed in your wallet (only the small network fee was spent). It will be tried again shortly.`,
      );
      return "done";
    }

    // 5. follow Relay until the ETH is on Base (about a minute)
    let st: ConvertStatus | null = null;
    let reported = !/^0x[0-9a-fA-F]{64}$/.test(hash);
    for (let i = 0; i < 75; i++) {
      try {
        st = await tradingApi.anyDepositStatus(reported ? { id: q.id } : { id: q.id, txHash: hash });
        reported = true;
        if (st.status !== "sent" && st.status !== "pending") break;
      } catch (err) {
        if (err instanceof TradingApiError && err.status > 0 && err.status < 500 && err.status !== 429) break;
      }
      await sleep(4_000);
    }
    if (st?.status === "success") {
      const eth = st.ethOut ? `about ${fmtCoin(st.ethOut, 18)} ETH` : "ETH";
      showSuccessNotification("Deposit converted", `${label} arrived as ${eth} on Base.`);
    } else if (st?.status === "refunded") {
      showWarningNotification("Deposit not converted", `${label} couldn't be converted and was sent back to your wallet on ${h.chainName}.`);
    } else if (st?.status === "failed") {
      showErrorNotification("Deposit not converted", `${label} couldn't be converted. It will be tried again later.`);
    }
    // still running: the Deposit popup keeps following it
    return "done";
  } catch (err) {
    const gas = isGasError(err);
    console.warn("[any-deposit] the wallet didn't send:", errText(err));
    // a gas error means nothing went out; after the deposit was handed over, anything else is left to Relay's
    // status (the server ends an unsent quote after 5 minutes)
    if (gas || !depositHandedOver) {
      await tradingApi.anyDepositStatus({ id: q.id, failed: gas ? "gas" : "send" }).catch(() => undefined);
    } else {
      showWarningNotification(
        "Checking your deposit",
        `${label}: the wallet didn't confirm sending. If it went out, the ETH arrives shortly; if not, it's tried again in a few minutes.`,
      );
      throw err;
    }
    if (!gas || !toldGas.has(chain.id)) {
      if (gas) toldGas.add(chain.id);
      showErrorNotification(
        "Deposit not converted",
        gas
          ? chain.sponsored
            ? `The network fee on ${chain.name} isn't covered right now. RaptorX will try again later.`
            : `Your wallet needs a little ${chain.nativeSymbol} on ${chain.name} to pay the network fee.`
          : `${label} couldn't be converted. It will be tried again later.`,
      );
    }
    throw err;
  }
}

/* ---------------- deposits under the minimum ---------------- */

/** Per wallet: coin -> balance already told about, kept in this tab too in case storage is blocked. */
const smallToldHere = new Map<string, Record<string, string>>();

/** Tells once (per coin and balance) that a deposit under the minimum was kept: src/lib/anyDeposit/smallNotice.ts. */
function warnSmallDeposits(wallet: string, holdings: AnyDepositHolding[], minUsd: number) {
  const storeKey = `rx-any-deposit-small:${wallet}`;
  let stored: Record<string, string> = {};
  try {
    const v = JSON.parse(localStorage.getItem(storeKey) ?? "{}");
    if (v && typeof v === "object") stored = v;
  } catch {
    /* private window or blocked storage: smallToldHere still stops repeats in this tab */
  }
  const { fresh, told } = smallDepositsToTell(holdings, { ...stored, ...smallToldHere.get(wallet) });
  if (!fresh.length) return;
  smallToldHere.set(wallet, told);
  try {
    localStorage.setItem(storeKey, JSON.stringify(told));
  } catch {
    /* see above */
  }
  const { title, text } = smallDepositMessage(fresh, minUsd);
  showWarningNotification(title, text, { duration: 15_000 });
}

/* ---------------- "Try now" ---------------- */

/** Coins the user asked to convert now ("Try now" on a coin that failed); the runner takes them first. */
const tryNow = new Set<string>();
let tryNowVersion = 0;
const tryNowListeners = new Set<() => void>();
const subscribeTryNow = (l: () => void) => {
  tryNowListeners.add(l);
  return () => tryNowListeners.delete(l);
};

/** "Try now" on a coin that failed: converted next, without waiting for its retry time. */
export function tryDepositNow(h: { chainId: number; token: string | null }): void {
  tryNow.add(coinKey(h));
  backoff.delete(coinKey(h));
  tryNowVersion++;
  tryNowListeners.forEach((l) => l());
}

/* ---------------- the runner ---------------- */

/** Mounted once (root layout): converts coins found on other networks while the user is signed in. */
export function AnyCoinDepositRunner() {
  const { user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { sendTransaction } = useSendTransaction();
  const qc = useQueryClient();
  const state = useAnyDepositState();
  const running = useRef(false);
  const tryNowAsked = useSyncExternalStore(subscribeTryNow, () => tryNowVersion, () => 0);

  useEffect(() => {
    const s = state.data;
    if (s?.enabled && s.wallet) warnSmallDeposits(s.wallet, s.holdings, s.minUsd);
  }, [state.data]);

  useEffect(() => {
    const s = state.data;
    if (!s?.enabled || !s.wallet || running.current || !walletsReady) return;
    const next =
      s.holdings.find((h) => tryNow.has(coinKey(h)) && (h.status === "failed" || h.status === "ready")) ??
      s.holdings.find((h) => h.status === "ready" && mayTry(h));
    if (!next) return;
    const wallet = s.wallet;
    const raptorx = wallets.find((w) => w.walletClientType?.startsWith("privy") && w.address.toLowerCase() === wallet);
    if (!raptorx) return;
    const retry = tryNow.delete(coinKey(next));

    running.current = true;
    void inOneTab(async () => {
      try {
        const r = await convertOne(next, wallet, raptorx.address, s.minUsd, sendTransaction, retry);
        if (r === "done") waitBeforeRetry(next, 60_000);
        else if (retry) showWarningNotification("Not converted", `${next.symbol} on ${next.chainName} is now under the $${s.minUsd} minimum.`);
      } catch (err) {
        // the server records why and holds the coin back; this tab waits too
        waitBeforeRetry(next, err instanceof TradingApiError && err.status === 429 ? 60_000 : 5 * 60_000);
        if (!(err instanceof TradingApiError) || err.status >= 500) console.warn("[any-deposit]", errText(err));
        // the user pressed "Try now": say why it didn't go (the automatic tries stay quiet)
        if (retry && err instanceof TradingApiError) {
          showErrorNotification(
            "Couldn't convert it now",
            err.status === 429 ? "You've tried a few times already. Please wait a few minutes." : err.message,
          );
        }
      }
    }).finally(() => {
      running.current = false;
      setProgress(null);
      void qc.invalidateQueries({ queryKey: anyDepositKey(user?.id) });
      void qc.invalidateQueries({ queryKey: tradingKeys.balances });
      void qc.invalidateQueries({ queryKey: ["cw-base-balances"] });
    });
  }, [state.data, wallets, walletsReady, sendTransaction, qc, user?.id, tryNowAsked]);

  return null;
}
