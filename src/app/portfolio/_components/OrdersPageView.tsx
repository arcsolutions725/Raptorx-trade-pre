"use client";

import { useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { List, Wallet } from "lucide-react";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { OrdersPagePanel, type OrdersView } from "@/components/ui/modal/MarketInfoModal";
import { ORDERS_VENUES, type OrdersVenue } from "@/components/ui/modal/ordersUi";
import { hrefForOrders } from "@/lib/appRoutes";
import { HubShell, HubSignedOut } from "./HubShell";

const VIEWS: Record<string, OrdersView> = {
  open: "open",
  positions: "positions",
  history: "trades",
  trades: "trades",
  withdrawals: "withdrawals",
};

/**
 * My orders and positions (design/orders.html), the second tab of the account section. The
 * popup's own panel (MarketInfoModal → OrdersPagePanel) brings the data, lists and actions:
 * summary strip, Open orders (Polymarket, with Cancel) · Positions · History · Withdrawals (Crypto),
 * per venue. The address bar names the venue and view, so every list has a link.
 */
export default function OrdersPageView() {
  const sp = useSearchParams();
  const view = VIEWS[sp.get("view")?.trim().toLowerCase() ?? ""] as OrdersView | undefined;
  const venueRaw = sp.get("venue")?.trim().toLowerCase();
  // withdrawals exist for Crypto only: a link that names just the view still lands there
  const venue: OrdersVenue | undefined =
    ORDERS_VENUES.find((v) => v.key === venueRaw)?.key ?? (view === "withdrawals" ? "crypto" : undefined);
  const tokenRaw = sp.get("token")?.trim().toLowerCase() ?? "";
  const token = useMemo(() => (/^0x[0-9a-f]{40}$/.test(tokenRaw) ? tokenRaw : null), [tokenRaw]);
  const onSelect = useCallback((v: OrdersVenue, tab: OrdersView, t: string | null) => {
    const href = hrefForOrders({ venue: v, view: tab === "trades" ? "history" : tab, token: t });
    window.history.replaceState(null, "", href);
  }, []);
  const { authenticated: privyAuth, ready } = usePrivy();
  const { isAuthenticated: phantomAuth } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;
  const signedOut = ready && !authenticated;
  const waiting = !ready && !phantomAuth;

  return (
    <HubShell
      active="orders"
      crumb={venue === "crypto" ? { href: "/base", label: "RexScreener" } : { href: "/rexmarkets", label: "Rex Predictions" }}
      current="My orders"
      busy={waiting}
    >
      <div className="page-head">
        <div className="page-head__title">
          <span className="rx-eyebrow">Account</span>
          <h1 className="pf-h1">My orders and positions</h1>
          <p className="pf-lede">
            Your Base trades and withdrawals, and your orders, positions and filled trades across Polymarket, Kalshi,
            Limitless, Myriad and Predict.fun.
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
          Base trades and withdrawals, and orders, positions and trade history on Polymarket, Kalshi, Limitless, Myriad
          and Predict.fun.
        </HubSignedOut>
      ) : waiting ? (
        <div className="hub-wait" role="status">
          <span className="rx-spin" aria-hidden="true" />
          <span>Loading your account…</span>
        </div>
      ) : (
        <OrdersPagePanel initialTab={view} initialVenue={venue} token={token} onSelect={onSelect} />
      )}
    </HubShell>
  );
}
