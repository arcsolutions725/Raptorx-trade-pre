"use client";

import { useCallback, useState } from "react";
import type { providers } from "ethers";
import {
  getMyriadOrderDomain,
  getMyriadOrderEip712Types,
  myriadOrderHash,
  MYRIAD_ORDER_BOOK_CHAIN_ID,
  type MyriadOrderStruct,
} from "@/lib/myriad/orderBookEip712";
import { formatMyriadTradeError } from "@/lib/myriad/formatMyriadTradeError";
import { myriadSessions } from "@/lib/myriad/session";
import { useMyriadBscWallet } from "@/hooks/useMyriadBscWallet";

export type MyriadCancelResult = { success: true } | { success: false; error: string };

/** Myriad's refusal → what to do next. */
function cancelErrorText(status: number, error: string): string {
  const low = error.toLowerCase();
  if (low.includes("filled") || low.includes("expired") || low.includes("not open") || low.includes("already")) {
    return "This order already filled, expired or was cancelled. The list will update in a moment.";
  }
  if (status === 404) return "Myriad can't find this order any more. The list will update in a moment.";
  return `${formatMyriadTradeError(error)} Try again.`;
}

/**
 * Cancel an open order-book order (Myriad DELETE /orders/:orderHash). Myriad wants the original order and a
 * fresh EIP-712 signature of it by the trader as ownership proof, plus the user's Myriad sign-in:
 * BNB Chain switch → sign-in (first time on this device) → order signature → cancel, all in the Cancel click.
 */
export function useMyriadCancelOrder(ethersSigner: providers.JsonRpcSigner | null) {
  const [cancelingHash, setCancelingHash] = useState<string | null>(null);
  const { toBsc, signIn } = useMyriadBscWallet(ethersSigner);

  const cancelOrder = useCallback(
    async (row: { orderHash: string; order: MyriadOrderStruct | null }): Promise<MyriadCancelResult> => {
      if (!ethersSigner) return { success: false, error: "Log in and connect your wallet to cancel." };
      const order = row.order;
      if (!order) {
        return { success: false, error: "This order can't be cancelled here. Cancel it on myriad.markets." };
      }
      if (myriadOrderHash(order).toLowerCase() !== row.orderHash.toLowerCase()) {
        return { success: false, error: "Order details don't match Myriad's. Reload the page and try again." };
      }
      setCancelingHash(row.orderHash);
      try {
        const ready = await toBsc();
        if (!ready.ok) return { success: false, error: ready.error };
        if (ready.address.toLowerCase() !== order.trader.toLowerCase()) {
          return { success: false, error: "This order was placed from another wallet. Switch to that wallet to cancel it." };
        }
        const auth = await signIn(ready.address, ready.sign);
        if ("error" in auth) return { success: false, error: auth.error };

        const signature = await (
          ethersSigner as providers.JsonRpcSigner & {
            _signTypedData: (domain: unknown, types: unknown, value: unknown) => Promise<string>;
          }
        )._signTypedData(getMyriadOrderDomain(), getMyriadOrderEip712Types(), order);

        const res = await myriadSessions().authedFetch(
          ready.address,
          `/api/myriad/orders/${row.orderHash}`,
          {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order, signature, network_id: MYRIAD_ORDER_BOOK_CHAIN_ID }),
          },
          { sign: auth.session ? ready.sign : undefined },
        );
        if (res.ok) return { success: true };
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: cancelErrorText(res.status, json.error ?? `HTTP ${res.status}`) };
      } catch (e) {
        return { success: false, error: formatMyriadTradeError(e) };
      } finally {
        setCancelingHash(null);
      }
    },
    [ethersSigner, toBsc, signIn],
  );

  return { cancelOrder, cancelingHash };
}
