import type { Metadata } from "next";
import type { OrdersView } from "@/components/ui/modal/MarketInfoModal";
import type { OrdersVenue } from "@/components/ui/modal/ordersUi";
import OrdersPageView from "../_components/OrdersPageView";

export const metadata: Metadata = {
  title: "My orders and positions",
  description:
    "Your open orders, live positions and filled trades on Polymarket, Kalshi, Limitless, Myriad and Predict.fun.",
  robots: { index: false, follow: false },
};

const VIEWS: Record<string, OrdersView> = {
  open: "open",
  positions: "positions",
  history: "trades",
  trades: "trades",
};
const VENUES: readonly OrdersVenue[] = ["polymarket", "kalshi", "limitless", "myriad", "predictfun"];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim().toLowerCase();

/**
 * design/orders.html: summary strip, Open orders · Positions · History, venue picker, the list.
 * `?view=open|positions|history` and `?venue=polymarket|kalshi|limitless|myriad|predictfun`
 * pick the starting tab (account links: "Trade history" → ?view=history).
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const view = VIEWS[first(sp.view) ?? ""];
  const venueRaw = first(sp.venue);
  const venue = VENUES.find((v) => v === venueRaw);
  return <OrdersPageView initialView={view} initialVenue={venue} />;
}
