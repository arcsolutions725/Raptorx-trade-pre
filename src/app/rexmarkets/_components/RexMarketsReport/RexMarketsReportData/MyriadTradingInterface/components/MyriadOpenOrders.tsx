"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@/contexts/WalletContext";
import { MyriadOrdersSignInNeeded, useMyriadMarketOpenOrders } from "@/hooks/useMyriadOpenOrdersModal";
import { useMyriadCancelOrder } from "@/hooks/useMyriadCancelOrder";
import { myriadPriceWeiToDecimal, myriadShareWeiToNumber } from "@/lib/myriad/parseMyriadModalApi";
import { myriadSessions, MyriadSignInError } from "@/lib/myriad/session";
import { showErrorNotification, showSuccessNotification } from "@/components/ui/notification";
import { getTimeAgo } from "@/utils/polymarketTrading";

/**
 * Market page, "Your orders" tab (order-book markets): this wallet's open orders on this market, each with
 * Cancel → Confirm cancel (the design's two-step cancel, design/js/pages.js). Styles: market.css (.mk-act).
 */
export default function MyriadOpenOrders({
  marketId,
  outcomeTitles,
}: {
  /** On-chain order-book market id (the one orders are placed on). */
  marketId: number;
  /** Titles of outcome 0 and 1 (binary order-book markets: Yes / No or the two names). */
  outcomeTitles: [string, string];
}) {
  const { eoaAddress, ethersSigner } = useWallet();
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch } = useMyriadMarketOpenOrders(eoaAddress, marketId, true);
  const { cancelOrder, cancelingHash } = useMyriadCancelOrder(ethersSigner);
  const [confirmHash, setConfirmHash] = useState<string | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [signingIn, setSigningIn] = useState(false);

  if (!eoaAddress) {
    return <div className="mk-msg">Log in to see your orders.</div>;
  }
  if (isLoading) {
    return (
      <div className="mk-msg" role="status">
        Loading your orders...
      </div>
    );
  }
  if (error instanceof MyriadOrdersSignInNeeded) {
    const showOrders = async () => {
      if (!ethersSigner) return;
      setSigningIn(true);
      try {
        await myriadSessions().get(eoaAddress, { sign: (m) => ethersSigner.signMessage(m) });
        await refetch();
      } catch (e) {
        showErrorNotification(
          "Myriad sign-in",
          e instanceof MyriadSignInError ? e.message : "Sign-in didn't go through. Try again.",
        );
      } finally {
        setSigningIn(false);
      }
    };
    return (
      <div className="mk-msg">
        <b>Sign in to see your orders</b>
        Myriad asks for one wallet signature before it shows your orders.
        <button
          type="button"
          className="rx-btn rx-btn--secondary rx-btn--s"
          onClick={() => void showOrders()}
          disabled={signingIn || !ethersSigner}
          aria-busy={signingIn || undefined}
        >
          {signingIn ? "Signing..." : "Show my orders"}
        </button>
      </div>
    );
  }
  if (error) {
    return <div className="mk-msg mk-msg--error">Could not load your orders. Try again in a minute.</div>;
  }

  const rows = (data ?? []).filter((o) => !gone.has(o.orderHash));
  if (rows.length === 0) {
    return (
      <div className="mk-msg">
        <b>No open orders</b>
        Orders you place here show until they fill or you cancel them.
      </div>
    );
  }

  const onCancel = async (row: (typeof rows)[number]) => {
    if (confirmHash !== row.orderHash) {
      setConfirmHash(row.orderHash);
      return;
    }
    const r = await cancelOrder(row);
    setConfirmHash(null);
    if (r.success) {
      setGone((prev) => new Set(prev).add(row.orderHash));
      showSuccessNotification("Order canceled");
      queryClient.invalidateQueries({ queryKey: ["myriad-orders-history"] });
      queryClient.invalidateQueries({ queryKey: ["myriad-orderbook"] });
    } else {
      showErrorNotification("Cancel order", r.error);
    }
  };

  return (
    <div className="mk-acts-list">
      {rows.map((o) => {
        const isBuy = o.side === 0;
        const outcome = outcomeTitles[o.outcomeId === 1 ? 1 : 0];
        const total = myriadShareWeiToNumber(o.amountWei);
        const filled = myriadShareWeiToNumber(o.filledAmountWei);
        const cents = Math.round(myriadPriceWeiToDecimal(o.priceWei) * 100);
        const created = o.createdAt ? new Date(o.createdAt) : null;
        const busy = cancelingHash === o.orderHash;
        const confirming = confirmHash === o.orderHash;
        return (
          <div key={o.orderHash} className="mk-act">
            <div className="mk-act__line">
              <span className={isBuy ? "is-buy" : "is-sell"}>{isBuy ? "Buy" : "Sell"}</span> <b>{outcome}</b> ·{" "}
              <span className="rx-num">{total.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span> shares at{" "}
              <span className="rx-num">{cents}¢</span>
              {filled > 0 ? (
                <>
                  {" "}
                  · <span className="rx-num">{filled.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>{" "}
                  filled
                </>
              ) : null}{" "}
              {created && !Number.isNaN(created.getTime()) ? (
                <span className="mk-act__time">{getTimeAgo(created)}</span>
              ) : null}
            </div>
            <button
              type="button"
              className={`rx-btn rx-btn--s ${confirming ? "rx-btn--danger" : "rx-btn--secondary"}`}
              onClick={() => void onCancel(o)}
              disabled={busy || !o.order}
              aria-busy={busy || undefined}
              title={o.order ? undefined : "Cancel this order on myriad.markets"}
            >
              {busy ? "Canceling..." : confirming ? "Confirm cancel" : "Cancel"}
            </button>
          </div>
        );
      })}
    </div>
  );
}
