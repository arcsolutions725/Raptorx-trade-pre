"use client";

import { useState, useCallback } from "react";
import { BigNumber } from "ethers";
import type { providers } from "ethers";
import { parseAbi } from "viem";
import {
  getMyriadOrderDomain,
  getMyriadOrderEip712Types,
  myriadObTokenId,
  myriadPriceToWeiString,
  myriadRandomNonceString,
  myriadSharesToWeiString,
  MYRIAD_OB_EXCHANGE_BSC,
  MYRIAD_ORDER_BOOK_CHAIN_ID,
  type MyriadOrderStruct,
} from "@/lib/myriad/orderBookEip712";
import { myriadBuyCostWei, myriadClampSellAmountWei } from "@/lib/myriad/orderMath";
import { ensureErc20AllowanceForSpender } from "@/lib/myriad/ensureErc20Allowance";
import { ensureErc1155OperatorForMarket } from "@/lib/myriad/ensureOutcomeTokenApproval";
import { MYRIAD_CONDITIONAL_TOKENS_BSC } from "@/lib/myriad/myriadBscConditionalTokens";
import { myriadBscPublicClient } from "@/lib/myriad/bscPublicClient";
import { formatMyriadTradeError } from "@/lib/myriad/formatMyriadTradeError";
import { myriadSessions } from "@/lib/myriad/session";
import { isMyriadOrderOpen, parseMyriadOrdersListPayload } from "@/lib/myriad/parseMyriadModalApi";
import { useMyriadBscWallet } from "@/hooks/useMyriadBscWallet";
import { tradeFeeConfig } from "@/lib/tradeFee/fee";
import { payTradeFee, type TradeFeeResult } from "@/lib/tradeFee/pay";

export type MyriadTimeInForce = "GTC" | "GTD" | "FOK" | "FAK";

export type MyriadPlaceOrderParams = {
  /** On-chain market id */
  marketId: number;
  /**
   * Ignored for POST /orders — Myriad Order Book API expects `network_id` = **EVM chain id** (BSC `56`),
   * not the market’s protocol `networkId` (e.g. `2741` from GET /markets). We always send `56`.
   * @see https://docs.myriad.markets/builders/myriad-order-book/order-book-api
   */
  networkId?: number;
  /** 0 = Yes, 1 = No */
  outcomeId: 0 | 1;
  /** 0 = buy, 1 = sell */
  side: 0 | 1;
  /** Human share amount (used when amountWei omitted) */
  shares: number;
  /** Limit / market price 0–1 (used when priceWei omitted) */
  price: number;
  /** Exact `price` field for API/EIP-712 (1e18-scaled decimal string). Prefer for limits from whole cents. */
  priceWei?: string;
  /** Exact `amount` field for API/EIP-712 (share wei). Prefer for buys from USD notional. */
  amountWei?: string;
  timeInForce?: MyriadTimeInForce;
  /** GTD only — unix seconds */
  expiration?: number;
  /**
   * Buy orders: ERC20 collateral from market (`token.address` on BSC). Required so we can
   * `approve(MYRIAD_OB_EXCHANGE_BSC)` before POST /orders — API rejects with insufficient allowance otherwise.
   */
  collateralTokenAddress?: string;
  /** Buy orders: taker fee (bps) at this price, so the allowance covers notional + fee. */
  takerFeeBps?: number;
  /** The collateral's decimals (18 on BNB Chain), for RaptorX's fee. */
  collateralDecimals?: number;
};

export type MyriadPlaceOrderResult = {
  success: boolean;
  orderHash?: string;
  status?: string;
  /** Shares actually sent (a sell is capped at the wallet's on-chain balance). */
  amountWei?: string;
  /** What filled right away, in collateral (null: unknown). The rest rests on the book. */
  filledUsd?: number | null;
  /** RaptorX's fee on what filled (lib/tradeFee). */
  fee?: TradeFeeResult;
  error?: string;
};

const WAD = BigInt(10) ** BigInt(18);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How many shares of a just-placed order filled: from the POST answer when it says filled, else the wallet's
 * order list read back for a few seconds (orders are priced through the book, so they usually match at once).
 */
async function readMyriadFill(
  trader: string,
  orderHash: string | undefined,
  status: string | undefined,
  amountWei: string,
): Promise<bigint | null> {
  if (/^filled$/i.test(status ?? "")) return BigInt(amountWei);
  if (!orderHash) return null;
  const params = new URLSearchParams({
    trader,
    network_id: String(MYRIAD_ORDER_BOOK_CHAIN_ID),
    limit: "20",
    page: "1",
  });
  let filled: bigint | null = null;
  for (let i = 0; i < 3; i++) {
    await sleep(1_500);
    try {
      const res = await myriadSessions().authedFetch(trader, `/api/myriad/orders?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) continue;
      const row = parseMyriadOrdersListPayload(await res.json()).find(
        (o) => o.orderHash.toLowerCase() === orderHash.toLowerCase(),
      );
      if (!row) continue;
      filled = BigInt(row.filledAmountWei || "0");
      if (row.status.toLowerCase() === "filled" && filled === BigInt(0)) filled = BigInt(row.amountWei || amountWei);
      if (!isMyriadOrderOpen(row) || filled >= BigInt(amountWei)) break;
    } catch {
      /* read again */
    }
  }
  return filled;
}

const erc1155BalanceAbi = parseAbi(["function balanceOf(address account, uint256 id) view returns (uint256)"]);

function parseMyriadOrderError(errorStr: string): string {
  if (!errorStr || typeof errorStr !== "string") return errorStr;
  const idx = errorStr.indexOf("Myriad orders ");
  if (idx === -1) return errorStr;
  const jsonStart = errorStr.indexOf("{", idx);
  if (jsonStart === -1) return errorStr.slice(idx);
  try {
    const obj = JSON.parse(errorStr.slice(jsonStart)) as {
      detail?: string;
      message?: string;
      error?: string;
    };
    return obj.error || obj.detail || obj.message || errorStr;
  } catch {
    return errorStr;
  }
}

/**
 * Sign a Myriad order-book order (EIP-712) and POST it via /api/myriad/orders, all inside one click:
 * BNB Chain switch → Myriad sign-in (first time on this device) → approval (first time) → order signature → submit.
 */
export function useMyriadOrder(ethersSigner: providers.JsonRpcSigner | null) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { toBsc, signIn } = useMyriadBscWallet(ethersSigner);

  const placeOrder = useCallback(
    async (params: MyriadPlaceOrderParams): Promise<MyriadPlaceOrderResult> => {
      if (!ethersSigner) {
        return { success: false, error: "Log in and connect a wallet to trade." };
      }
      const mid = params.marketId;
      if (!Number.isFinite(mid) || mid <= 0) {
        return { success: false, error: "Invalid market" };
      }
      const shares = params.shares;
      const price = params.price;
      const hasAmountWei =
        typeof params.amountWei === "string" && params.amountWei.length > 0 && params.amountWei !== "0";
      const hasPriceWei =
        typeof params.priceWei === "string" && params.priceWei.length > 0 && params.priceWei !== "0";
      if (!hasAmountWei && (!Number.isFinite(shares) || shares <= 0)) {
        return { success: false, error: "Invalid size or price" };
      }
      if (!hasPriceWei && (!Number.isFinite(price) || price <= 0 || price > 1)) {
        return { success: false, error: "Invalid size or price" };
      }

      setIsSubmitting(true);
      setError(null);
      try {
        const ready = await toBsc();
        if (!ready.ok) return { success: false, error: ready.error };
        const traderAddress = ready.address;

        const priceWei = params.priceWei ?? myriadPriceToWeiString(price);
        let amountWei = params.amountWei ?? myriadSharesToWeiString(shares);
        if (amountWei === "0" || priceWei === "0") {
          return { success: false, error: "Amount too small after rounding" };
        }

        // a sell can't ask for more shares than the wallet holds (the portfolio API rounds)
        if (params.side === 1) {
          let balance: bigint | null = null;
          try {
            balance = await myriadBscPublicClient.readContract({
              address: MYRIAD_CONDITIONAL_TOKENS_BSC,
              abi: erc1155BalanceAbi,
              functionName: "balanceOf",
              args: [traderAddress as `0x${string}`, myriadObTokenId(mid, params.outcomeId)],
            });
          } catch {
            balance = null; // RPC trouble: let Myriad check the balance
          }
          if (balance !== null) {
            amountWei = myriadClampSellAmountWei(amountWei, balance);
            if (amountWei === "0") {
              return { success: false, error: "You have no shares of this outcome to sell. Refresh the page and check your position." };
            }
          }
        }

        // Myriad sign-in before any approval, so a refused sign-in sends nothing on-chain
        const auth = await signIn(traderAddress, ready.sign);
        if ("error" in auth) return { success: false, error: auth.error };

        /** Buys lock collateral via the OB exchange; Myriad checks the ERC20 allowance for notional + fee. */
        if (params.side === 0) {
          const token = params.collateralTokenAddress?.trim();
          if (!token || !token.startsWith("0x")) {
            return {
              success: false,
              error: "This market has no collateral token on file. Reload the market page and try again.",
            };
          }
          const minAllowance = BigNumber.from(
            myriadBuyCostWei(amountWei, priceWei, params.takerFeeBps ?? 0).toString(),
          );
          try {
            await ensureErc20AllowanceForSpender(ethersSigner, token, MYRIAD_OB_EXCHANGE_BSC, minAllowance);
          } catch (e) {
            return {
              success: false,
              error: `Approval didn't go through: ${formatMyriadTradeError(e)} Press Buy again to retry.`,
            };
          }
        }

        /** Sells move ERC1155 outcome shares via the OB exchange — `setApprovalForAll(exchange, true)` on its Conditional Tokens. */
        if (params.side === 1) {
          try {
            await ensureErc1155OperatorForMarket(ethersSigner, MYRIAD_CONDITIONAL_TOKENS_BSC, MYRIAD_OB_EXCHANGE_BSC);
          } catch (e) {
            return {
              success: false,
              error: `Approval didn't go through: ${formatMyriadTradeError(e)} Press Sell again to retry.`,
            };
          }
        }

        const nonce = myriadRandomNonceString();
        const tif = params.timeInForce ?? "GTC";
        const expiration =
          tif === "GTD" && params.expiration && params.expiration > 0 ? String(params.expiration) : "0";

        const orderForApi: MyriadOrderStruct = {
          trader: traderAddress,
          marketId: String(mid),
          outcomeId: params.outcomeId,
          side: params.side,
          amount: amountWei,
          price: priceWei,
          minFillAmount: "0",
          nonce,
          expiration,
        };

        const signature = await (
          ethersSigner as providers.JsonRpcSigner & {
            _signTypedData: (domain: unknown, types: unknown, value: unknown) => Promise<string>;
          }
        )._signTypedData(getMyriadOrderDomain(), getMyriadOrderEip712Types(), orderForApi);

        const res = await myriadSessions().authedFetch(
          traderAddress,
          "/api/myriad/orders",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              order: orderForApi,
              signature,
              networkId: MYRIAD_ORDER_BOOK_CHAIN_ID,
              time_in_force: tif,
            }),
          },
          // only offer a second sign-in when the first one worked (no double prompts when Myriad's sign-in is down)
          { sign: auth.session ? ready.sign : undefined },
        );

        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          orderHash?: string;
          status?: string;
        };
        if (!res.ok) {
          throw new Error(data?.error || `Order failed (${res.status})`);
        }

        // RaptorX's fee on what filled now (at the order's price); a part left on the book isn't charged
        let filledUsd: number | null = null;
        let fee: TradeFeeResult = { status: "off" };
        const token = params.collateralTokenAddress?.trim();
        if (tradeFeeConfig() && token?.startsWith("0x")) {
          const filledWei = await readMyriadFill(traderAddress, data.orderHash, data.status, amountWei);
          if (filledWei !== null) {
            filledUsd = Number((filledWei * BigInt(priceWei)) / WAD) / 1e18;
            if (filledUsd > 0) {
              fee = await payTradeFee({
                signer: ethersSigner,
                chainId: MYRIAD_ORDER_BOOK_CHAIN_ID,
                gasToken: "BNB",
                token,
                decimals: params.collateralDecimals ?? 18,
                notionalUsd: filledUsd,
                waitForFundsMs: params.side === 1 ? 20_000 : 0,
              });
            }
          }
        }
        return {
          success: true,
          orderHash: data.orderHash,
          status: data.status,
          amountWei,
          filledUsd,
          fee,
        };
      } catch (e) {
        const err = e instanceof Error ? e : new Error("Order failed");
        const raw = parseMyriadOrderError(err.message);
        // Myriad counts shares already in open sell orders as used (docs: "Reserved funds")
        const message =
          params.side === 1 && /insufficient|exceeds|not enough/i.test(raw) && !/allowance|approv/i.test(raw)
            ? "Not enough free shares: some may be in your open sell orders. Cancel them under Your orders or sell less."
            : formatMyriadTradeError(raw);
        setError(new Error(message));
        return { success: false, error: message };
      } finally {
        setIsSubmitting(false);
      }
    },
    [ethersSigner, toBsc, signIn]
  );

  return { placeOrder, isSubmitting, error };
}
