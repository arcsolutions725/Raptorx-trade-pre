"use client";

import { usePrivy } from "@privy-io/react-auth";
import { List, Wallet } from "lucide-react";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { OrdersPagePanel, type OrdersView } from "@/components/ui/modal/MarketInfoModal";
import type { OrdersVenue } from "@/components/ui/modal/ordersUi";
import { HubShell, HubSignedOut } from "./HubShell";

/**
 * My orders and positions (design/orders.html), the second tab of the account section. The
 * popup's own panel (MarketInfoModal → OrdersPagePanel) brings the data, lists and actions:
 * summary strip, Open orders (Polymarket, with Cancel) · Positions · History, per venue.
 */
export default function OrdersPageView({
  initialView,
  initialVenue,
}: {
  initialView?: OrdersView;
  initialVenue?: OrdersVenue;
}) {
  const { authenticated: privyAuth, ready } = usePrivy();
  const { isAuthenticated: phantomAuth } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;
  const signedOut = ready && !authenticated;
  const waiting = !ready && !phantomAuth;

  return (
    <HubShell
      active="orders"
      crumb={{ href: "/rexmarkets", label: "Rex Predictions" }}
      current="My orders"
      busy={waiting}
    >
      <div className="page-head">
        <div className="page-head__title">
          <span className="rx-eyebrow">Account</span>
          <h1 className="pf-h1">My orders and positions</h1>
          <p className="pf-lede">
            Your open orders, live positions and filled trades across Polymarket, Kalshi, Limitless, Myriad and
            Predict.fun.
          </p>
        </div>
        {!signedOut ? (
          <div className="pf-tools">
            <button className="rx-btn rx-btn--secondary" type="button" onClick={() => requestShellAction("deposit")}>
              <Wallet className="size-3.5" aria-hidden="true" />
              Deposit or withdraw
            </button>
          </div>
        ) : null}
      </div>

      {signedOut ? (
        <HubSignedOut
          id="ordersSignedOut"
          icon={<List className="size-7 text-rx-gold" aria-hidden="true" />}
          title="Log in to see your orders and positions"
          onLogin={() => requestShellAction("account")}
        >
          Open orders, positions and trade history on Polymarket, Kalshi, Limitless, Myriad and Predict.fun.
        </HubSignedOut>
      ) : waiting ? (
        <div className="hub-wait" role="status">
          <span className="rx-spin" aria-hidden="true" />
          <span>Loading your account…</span>
        </div>
      ) : (
        <OrdersPagePanel initialTab={initialView} initialVenue={initialVenue} />
      )}
    </HubShell>
  );
}
