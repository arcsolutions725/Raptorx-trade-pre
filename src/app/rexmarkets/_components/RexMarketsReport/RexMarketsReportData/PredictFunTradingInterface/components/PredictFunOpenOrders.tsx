"use client";

import { useMemo, useState } from "react";
import { usePredictFunSigner } from "@/hooks/usePredictFunSigner";
import { usePredictFunAuthJwt } from "@/hooks/usePredictFunAuthJwt";
import { usePredictFunCancelOrders, usePredictFunOpenOrders } from "@/hooks/usePredictFunOpenOrders";
import { predictFunOrderOutcomeName, type PredictFunOpenOrder } from "@/lib/predictfun/predictFunOpenOrders";
import { friendlyPredictFunError } from "@/lib/predictfun/predictFunTx";
import { BusyLabel, CancelOrderButton } from "@/components/ui/modal/ordersUi";
import {
  showErrorNotification,
  showInfoNotification,
  showSuccessNotification,
} from "@/components/ui/notification/index";
import type { PredictFunApiMarket } from "@/lib/predictfun/mapPredictFunMarketRow";
import "@/styles/pages/market-venues-b.css";

type PredictFunOpenOrdersProps = {
  /** The markets on this page (one, or a category's sub-markets): their orders are listed. */
  markets: PredictFunApiMarket[];
};

const sharesFmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const centsFmt = (p: number) => `${(p * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}¢`;

/**
 * "Open orders" feed tab on a Predict.fun market page: the user's resting orders here, each with Cancel → Confirm
 * cancel. Reading needs a Predict.fun sign-in; a trade or cancel from this page signs in, and so does
 * "Show my open orders" (one free signature, saved 24 h). Cancel removes the order from the book through the API:
 * no transaction, no fee.
 */
export default function PredictFunOpenOrders({ markets }: PredictFunOpenOrdersProps) {
  const { authenticated, eoaAddress, signer } = usePredictFunSigner();
  const enabled = authenticated && !!eoaAddress;
  const { jwt, tradingAddress, signIn, isLoading: signingIn } = usePredictFunAuthJwt(signer, eoaAddress, enabled);
  const { orders, isLoading, error, sessionExpired } = usePredictFunOpenOrders({
    jwt,
    owner: tradingAddress,
    enabled,
  });
  const { cancel, cancelingIds } = usePredictFunCancelOrders(signer);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [cancelledIds, setCancelledIds] = useState<ReadonlySet<string>>(() => new Set());

  const marketById = useMemo(() => {
    const map = new Map<string, PredictFunApiMarket>();
    for (const m of markets) if (m?.id != null) map.set(String(m.id), m);
    return map;
  }, [markets]);

  const visible = useMemo(
    () => orders.filter((o) => marketById.has(o.marketId) && !cancelledIds.has(o.id)),
    [orders, marketById, cancelledIds]
  );

  const handleShow = async () => {
    try {
      // a saved token the API refused needs a new signature
      await signIn(sessionExpired ? { force: true } : undefined);
    } catch (e) {
      showErrorNotification("Couldn't sign in", friendlyPredictFunError(e));
    }
  };

  const handleCancel = async (order: PredictFunOpenOrder) => {
    if (confirmId !== order.id) {
      setConfirmId(order.id);
      return;
    }
    try {
      const result = await cancel([order.id]);
      setConfirmId(null);
      if (result.done) setCancelledIds((prev) => new Set(prev).add(order.id));
      if (result.message) showInfoNotification("Cancel order", result.message);
      else showSuccessNotification("Order cancelled", "It's off the book.");
    } catch (e) {
      showErrorNotification("Cancel failed", friendlyPredictFunError(e));
    }
  };

  if (!enabled) {
    return <div className="mk-msg">Log in to see your open orders on this market.</div>;
  }

  if (!jwt || sessionExpired) {
    return (
      <div className="mk-msg">
        <span>Your open orders on this market show here.</span>
        <button
          type="button"
          className="rx-btn rx-btn--secondary rx-btn--s"
          onClick={() => void handleShow()}
          disabled={signingIn || !signer}
          aria-busy={signingIn || undefined}
        >
          <BusyLabel busy={signingIn} busyText="Check your wallet…">
            Show my open orders
          </BusyLabel>
        </button>
        <span>Your wallet signs a message to read them. It&apos;s free.</span>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="mk-msg" role="status">
        Loading your orders…
      </div>
    );
  }

  if (error) {
    return <div className="mk-msg">{error.message || "Couldn't load your open orders. Try again."}</div>;
  }

  if (visible.length === 0) {
    return <div className="mk-msg">No open orders on this market. Limit orders you place here wait in this list.</div>;
  }

  return (
    <div className="mk-acts-list">
      {visible.map((order) => {
        const market = marketById.get(order.marketId);
        const outcome = predictFunOrderOutcomeName(order.tokenId, market) ?? "Outcome";
        const title = String(market?.title ?? market?.question ?? "").trim();
        return (
          <div key={order.id} className="mk-act">
            <div className="mk-act__line">
              <span className={order.side === "buy" ? "is-buy" : "is-sell"}>
                {order.side === "buy" ? "Buy" : "Sell"}
              </span>{" "}
              <b>{outcome}</b> @ <span className="rx-num">{centsFmt(order.price01)}</span>{" "}
              <span className="rx-num mkb-act__size">
                {sharesFmt(order.filledShares)} / {sharesFmt(order.shares)} filled
              </span>
              {markets.length > 1 && title ? <span className="mkb-act__sub">{title}</span> : null}
            </div>
            <CancelOrderButton
              confirming={confirmId === order.id}
              busy={cancelingIds.has(order.id)}
              onClick={() => void handleCancel(order)}
              marketLabel={title || outcome}
            />
          </div>
        );
      })}
    </div>
  );
}
