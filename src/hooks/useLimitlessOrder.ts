"use client";

/**
 * Limitless trading from the user's own wallet, through our partner API routes (lib/limitless/contract.ts).
 *
 * One click on Buy / Sell does it all (no separate set-up step, owner 2026-12-08):
 *   1. the wallet on Base (moveToChain)
 *   2. first trade from this wallet: sign Limitless's message once -> our server creates its sub-account
 *   3. missing approvals (from the market's venue: exchange, NegRisk adapter, fee module) -> on-chain approve
 *   4. build + sign the EIP-712 order (lib/limitless/order.ts) -> POST /api/limitless/orders
 *   5. a wrong legacy fee rate (FEE_RATE_MISMATCH) -> sign once more with Limitless's rate
 *   6. a market order held by the taker delay (DELAYED) -> read its status once it is released
 *   7. something filled -> RaptorX's fee in USDC from the wallet (lib/tradeFee; buys keep it out of the amount)
 */
import { useCallback, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getAccessToken, usePrivy, useWallets } from "@privy-io/react-auth";
import {
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  http,
  maxUint256,
  stringToHex,
} from "viem";
import { base } from "viem/chains";
import { BASE_RPC_URL } from "@/constants/api";
import { USDC_BASE_ADDRESS, USDC_BASE_DECIMALS } from "@/constants/tokens";
import { useWallet } from "@/contexts/WalletContext";
import { moveToChain, type Eip1193 } from "@/lib/wallet/evmChain";
import { buyOrderBudget, tradeFeeConfig } from "@/lib/tradeFee/fee";
import { payTradeFee, type TradeFeeResult } from "@/lib/tradeFee/pay";
import {
  LIMITLESS_FILLED_STATUSES,
  LIMITLESS_ROUTES,
  type LimitlessAccountStatus,
  type LimitlessErrorBody,
  type LimitlessErrorCode,
  type LimitlessOrderStatus,
  type LimitlessPlacedOrder,
  type LimitlessTradingStatus,
} from "@/lib/limitless/contract";
import {
  buildLimitlessOrder,
  limitlessOrderTypedData,
  orderAmounts,
  requiredApprovals,
  signedFeeRateBps,
  type LimitlessApproval,
  type LimitlessOrderAmounts,
  type LimitlessSide,
  type LimitlessVenue,
} from "@/lib/limitless/order";

export type { LimitlessVenue };

const basePublic = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });

const ERC1155_APPROVAL_ABI = [
  {
    type: "function",
    name: "isApprovedForAll",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "operator", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "setApprovalForAll",
    stateMutability: "nonpayable",
    inputs: [
      { name: "operator", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
] as const;

/* ------------------------------------------------------------- API calls */

type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; body: LimitlessErrorBody };

async function limitlessApi<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<ApiResult<T>> {
  const token = await getAccessToken().catch(() => null);
  if (!token) return { ok: false, status: 401, body: { error: "Sign in to continue.", code: "UNAUTHORIZED" } };
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, body: { error: "Network error. Check your connection.", code: "UPSTREAM_UNAVAILABLE" } };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = data as Partial<LimitlessErrorBody>;
    return {
      ok: false,
      status: res.status,
      body: { error: b.error || "Something went wrong. Please try again.", code: b.code ?? "INTERNAL", ...(b.expectedFeeRateBps !== undefined ? { expectedFeeRateBps: b.expectedFeeRateBps } : {}) },
    };
  }
  return { ok: true, data: data as T };
}

/** Is Limitless trading switched on (partner token set on the server), and Limitless's trading mode. */
export function useLimitlessTradingStatus() {
  return useQuery({
    queryKey: ["limitless-trading-status"],
    queryFn: async (): Promise<LimitlessTradingStatus> => {
      const res = await fetch(LIMITLESS_ROUTES.status, { cache: "no-store" });
      if (!res.ok) return { configured: false, mode: "normal" };
      return (await res.json()) as LimitlessTradingStatus;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/* --------------------------------------------------------------- helpers */

/** Wallets that have their sub-account (this tab). */
const readyWallets = new Set<string>();

const FEE_KEY = (address: string) => `rx-limitless-fee:${address.toLowerCase()}`;
function storedFeeRate(address: string): number | null {
  try {
    const v = Number(window.localStorage.getItem(FEE_KEY(address)));
    return Number.isInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  }
}
function storeFeeRate(address: string, rate: number) {
  try {
    window.localStorage.setItem(FEE_KEY(address), String(rate));
  } catch {
    /* private mode: fine, we learn it again */
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A wallet error -> short text ("cancelled" when the user said no). */
function walletErrorText(e: unknown): { error: string; cancelled: boolean } {
  const msg = e instanceof Error ? (e as { shortMessage?: string }).shortMessage || e.message : String(e);
  if (/user (rejected|denied|cancel|exited|closed)|rejected the request|denied transaction|cancelled|canceled/i.test(msg)) {
    return { error: "You cancelled in your wallet.", cancelled: true };
  }
  if (/insufficient funds|gas required exceeds/i.test(msg)) {
    return { error: "Not enough ETH on Base for the network fee.", cancelled: false };
  }
  return { error: msg.length > 160 ? `${msg.slice(0, 157)}…` : msg, cancelled: false };
}

/* ----------------------------------------------------------------- order */

export interface LimitlessTradeInput {
  marketSlug: string;
  venue: LimitlessVenue;
  /** The outcome's position id (tokens.yes / tokens.no). */
  tokenId: string;
  /** market.metadata.fee */
  feeEnabled: boolean;
  side: LimitlessSide;
  /** "FOK" = market order, "GTC" = limit order. */
  orderType: "FOK" | "GTC";
  /** BUY: USDC to spend. */
  usd?: number;
  /** SELL: shares to sell, and the shares held (caps the order). */
  shares?: number;
  sharesBalance?: number;
  /** GTC: limit price, 0-1. */
  price?: number;
  postOnly?: boolean;
  /** market.collateralToken.address (USDC on Base). */
  usdc?: string;
}

export type LimitlessTradeOutcome =
  | {
      ok: true;
      orderId: string | null;
      /** filled: traded. resting: a limit order on the book. pending: still settling. not_filled: killed. */
      state: "filled" | "resting" | "pending" | "not_filled";
      filledUsd: number | null;
      filledShares: number | null;
      amounts: LimitlessOrderAmounts;
      /** RaptorX's fee on what filled. */
      fee: TradeFeeResult;
    }
  | { ok: false; error: string; code?: LimitlessErrorCode | "CANCELLED" };

export type LimitlessTradeStep = "idle" | "network" | "account" | "approve" | "sign" | "submit" | "fee";

export function useLimitlessOrder() {
  const { wallets } = useWallets();
  const { user } = usePrivy();
  const { ethersSigner, eoaAddress } = useWallet();
  const [step, setStep] = useState<LimitlessTradeStep>("idle");

  const placeOrder = useCallback(
    async (input: LimitlessTradeInput): Promise<LimitlessTradeOutcome> => {
      if (!eoaAddress || !ethersSigner) return { ok: false, error: "Connect your wallet to trade." };
      const address = eoaAddress;
      // a buy's amount covers the order and RaptorX's fee on it
      const feeCfg = tradeFeeConfig();
      const orderUsd =
        input.side === "BUY" && input.usd !== undefined && feeCfg ? buyOrderBudget(input.usd, feeCfg.bps) : input.usd;
      const amountsResult = orderAmounts({
        side: input.side,
        orderType: input.orderType,
        usd: orderUsd,
        shares: input.shares,
        sharesBalance: input.sharesBalance,
        price: input.price,
      });
      if (!amountsResult.ok) return { ok: false, error: amountsResult.error };
      const amounts = amountsResult.amounts;

      try {
        // 1. Base
        setStep("network");
        const wallet =
          wallets.find((w) => w.address?.toLowerCase() === address.toLowerCase()) ??
          wallets.find((w) => w.address === user?.wallet?.address) ??
          wallets.find((w) => w.walletClientType === "privy");
        const moved = await moveToChain(base.id, { wallet, signer: ethersSigner, chainName: "Base" });
        if (!moved.ok) return { ok: false, error: moved.error };
        const provider = (moved.provider ?? (await wallet?.getEthereumProvider())) as Eip1193 | null | undefined;
        if (!provider) return { ok: false, error: "Wallet not available. Reconnect and try again." };
        const client = createWalletClient({
          account: address,
          chain: base,
          transport: custom(provider as Parameters<typeof custom>[0]),
        });

        // 2. the wallet's Limitless sub-account (first trade only)
        const ensureAccount = async (force = false): Promise<LimitlessTradeOutcome | null> => {
          if (!force && readyWallets.has(address.toLowerCase())) return null;
          setStep("account");
          const st = await limitlessApi<LimitlessAccountStatus>("GET", `${LIMITLESS_ROUTES.account}?address=${address}`);
          if (!st.ok) return { ok: false, error: st.body.error, code: st.body.code };
          let status = st.data;
          if (status.status === "needs_signature") {
            const signature = await client.signMessage({ account: address, message: status.signingMessage });
            const created = await limitlessApi<LimitlessAccountStatus>("POST", LIMITLESS_ROUTES.account, {
              address,
              signingMessage: stringToHex(status.signingMessage),
              signature,
            });
            if (!created.ok) return { ok: false, error: created.body.error, code: created.body.code };
            status = created.data;
          }
          if (status.status === "taken") {
            return {
              ok: false,
              code: "ACCOUNT_TAKEN",
              error: "This wallet already has its own Limitless account, so it can't trade here yet. Use it on limitless.exchange.",
            };
          }
          readyWallets.add(address.toLowerCase());
          return null;
        };
        const accountProblem = await ensureAccount();
        if (accountProblem) return accountProblem;

        // 3. approvals, all from the market's venue
        const approvals = requiredApprovals({ side: input.side, venue: input.venue, postOnly: input.postOnly, usdc: input.usdc });
        for (const a of approvals) {
          if (await hasApproval(a, address, BigInt(amounts.makerAmount))) continue;
          setStep("approve");
          const hash =
            a.kind === "erc20"
              ? await client.writeContract({ address: a.token, abi: erc20Abi, functionName: "approve", args: [a.spender, maxUint256] })
              : await client.writeContract({ address: a.token, abi: ERC1155_APPROVAL_ABI, functionName: "setApprovalForAll", args: [a.spender, true] });
          const receipt = await basePublic.waitForTransactionReceipt({ hash, timeout: 120_000 });
          if (receipt.status !== "success") return { ok: false, error: `Approving ${a.label} failed. Try again.` };
        }

        // 4. sign + submit (5. once more with Limitless's fee rate if ours was wrong)
        const submit = async (feeRateBps: number) => {
          const order = buildLimitlessOrder({ maker: address, tokenId: input.tokenId, side: input.side, amounts, feeRateBps });
          setStep("sign");
          const typed = limitlessOrderTypedData(order, input.venue.exchange);
          const signature = await client.signTypedData({ account: address, ...typed });
          setStep("submit");
          return limitlessApi<LimitlessPlacedOrder>("POST", LIMITLESS_ROUTES.orders, {
            order: { ...order, signature },
            orderType: input.orderType,
            marketSlug: input.marketSlug,
            ...(input.postOnly && input.orderType === "GTC" ? { postOnly: true } : {}),
          });
        };
        let fee = signedFeeRateBps({ venue: input.venue, feeEnabled: input.feeEnabled, profileFeeRateBps: storedFeeRate(address) });
        let placed = await submit(fee);
        if (!placed.ok && placed.body.code === "NEEDS_ACCOUNT") {
          readyWallets.delete(address.toLowerCase());
          const again = await ensureAccount(true);
          if (again) return again;
          placed = await submit(fee);
        }
        if (!placed.ok && placed.body.code === "FEE_RATE_MISMATCH" && typeof placed.body.expectedFeeRateBps === "number") {
          fee = placed.body.expectedFeeRateBps;
          storeFeeRate(address, fee);
          placed = await submit(fee);
        }
        if (!placed.ok) return { ok: false, error: placed.body.error, code: placed.body.code };

        // 6. taker delay: the order is released at eligibleAt, then matched
        let { settlementStatus, matched, filledUsd, filledShares } = placed.data;
        const orderId = placed.data.orderId;
        if (orderId && (settlementStatus === "DELAYED" || settlementStatus === "RETRYING")) {
          const releaseIn = Date.parse(placed.data.eligibleAt ?? "") - Date.now();
          let wait = Math.min(4_000, Math.max(400, (Number.isFinite(releaseIn) ? releaseIn : 500) + 800));
          for (let i = 0; i < 3; i++) {
            await sleep(wait);
            wait = 1_200;
            const st = await limitlessApi<{ results: LimitlessOrderStatus[] }>("POST", LIMITLESS_ROUTES.statusBatch, {
              address,
              items: [{ orderId }],
            });
            const r = st.ok ? st.data.results[0] : null;
            if (!r?.settlementStatus) continue;
            settlementStatus = r.settlementStatus;
            matched = matched || r.matched;
            filledUsd = r.filledUsd ?? filledUsd;
            filledShares = r.filledShares ?? filledShares;
            if (settlementStatus !== "DELAYED" && settlementStatus !== "RETRYING") break;
          }
        }

        if (settlementStatus === "FAILED") {
          return { ok: false, error: "The trade didn't settle. Nothing left your wallet; try again." };
        }
        const state: "filled" | "resting" | "pending" | "not_filled" =
          matched || LIMITLESS_FILLED_STATUSES.has(settlementStatus ?? "")
            ? "filled"
            : settlementStatus === "DELAYED" || settlementStatus === "RETRYING"
              ? "pending"
              : input.orderType === "GTC" && settlementStatus !== "CANCELED"
                ? "resting"
                : "not_filled";

        // 7. RaptorX's fee on what filled (a market buy fills all or nothing; a sale's USDC can land a moment later)
        const feeNotional =
          state !== "filled"
            ? 0
            : (filledUsd ?? (input.side === "BUY" && input.orderType === "FOK" ? (orderUsd ?? 0) : 0));
        let raptorFee: TradeFeeResult = { status: "off" };
        if (feeNotional > 0 && feeCfg) {
          setStep("fee");
          raptorFee = await payTradeFee({
            signer: ethersSigner,
            chainId: base.id,
            gasToken: "ETH",
            token: input.usdc?.startsWith("0x") ? input.usdc : USDC_BASE_ADDRESS,
            decimals: USDC_BASE_DECIMALS,
            notionalUsd: feeNotional,
            waitForFundsMs: input.side === "SELL" ? 20_000 : 0,
          });
        }
        return { ok: true, orderId, state, filledUsd, filledShares, amounts, fee: raptorFee };
      } catch (e) {
        const { error, cancelled } = walletErrorText(e);
        return { ok: false, error, ...(cancelled ? { code: "CANCELLED" as const } : {}) };
      } finally {
        setStep("idle");
      }
    },
    [wallets, user?.wallet?.address, ethersSigner, eoaAddress],
  );

  return { placeOrder, step, isSubmitting: step !== "idle" };
}

/** Is this approval already in place for an order of `makerAmount` (raw)? */
async function hasApproval(a: LimitlessApproval, owner: `0x${string}`, makerAmount: bigint): Promise<boolean> {
  try {
    if (a.kind === "erc1155") {
      return await basePublic.readContract({
        address: a.token,
        abi: ERC1155_APPROVAL_ABI,
        functionName: "isApprovedForAll",
        args: [owner, a.spender],
      });
    }
    const allowance = await basePublic.readContract({
      address: a.token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [owner, a.spender],
    });
    // We approve the maximum (as the docs advise), so a small leftover allowance is topped up once: it could
    // cover this order but not this order plus the wallet's other open buys, if Limitless counts those too.
    const FLOOR = BigInt(1_000_000) * BigInt(1_000_000); // $1M in raw USDC
    return allowance >= makerAmount && allowance >= FLOOR;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- cancel */

/** Cancel the wallet's open Limitless orders (our partner route, onBehalfOf its sub-account). */
export function useLimitlessCancelOrders() {
  const queryClient = useQueryClient();
  const { eoaAddress } = useWallet();
  return useMutation({
    mutationFn: async (orderIds: string[]) => {
      if (!eoaAddress) throw new Error("Connect your wallet first.");
      const res = await limitlessApi<{ canceled?: string[]; failed?: { orderId: string; message?: string }[] }>(
        "POST",
        LIMITLESS_ROUTES.cancelBatch,
        { address: eoaAddress, orderIds },
      );
      if (!res.ok) {
        // no RaptorX sub-account for this wallet: the orders were placed on limitless.exchange itself
        if (res.body.code === "NEEDS_ACCOUNT" || res.body.code === "ACCOUNT_TAKEN") {
          throw new Error("This order wasn't placed through RaptorX. Cancel it on limitless.exchange.");
        }
        throw new Error(res.body.error);
      }
      const failed = res.data.failed ?? [];
      if (failed.length && failed.length === orderIds.length) {
        throw new Error(failed[0]?.message || "Couldn't cancel this order.");
      }
      return res.data;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["limitless-portfolio-positions"] });
    },
  });
}
