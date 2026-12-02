import type { Metadata } from "next";
import { Suspense } from "react";
import OrdersPageView from "../_components/OrdersPageView";

export const metadata: Metadata = {
  title: "My orders and positions",
  description:
    "Your Base trades and withdrawals, and your open orders, live positions and filled trades on Polymarket, Kalshi, Limitless, Myriad and Predict.fun.",
  robots: { index: false, follow: false },
};

/**
 * design/orders.html: summary strip, Open orders · Positions · History, venue picker, the list.
 * `?view=open|positions|history|withdrawals` and
 * `?venue=crypto|polymarket|kalshi|limitless|myriad|predictfun` pick the tab, and `?token=0x…` the
 * coin of the Crypto history (read in the view, which keeps the address bar in step).
 */
export default function OrdersPage() {
  return (
    <Suspense>
      <OrdersPageView />
    </Suspense>
  );
}
