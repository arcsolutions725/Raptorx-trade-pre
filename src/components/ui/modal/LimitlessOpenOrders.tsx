"use client";

/**
 * Limitless open orders for My orders (the "Open orders" view, same table as Polymarket's).
 * The list: every market's live orders from the wallet's public portfolio (no sign-in; Limitless's signed
 * user-orders read is per market only). Cancel: our partner route (onBehalfOf the wallet's sub-account),
 * once Limitless trading is switched on.
 */
import { useState } from "react";
import { useLimitlessOpenOrders } from "@/hooks/useLimitlessPortfolio";
import { useLimitlessCancelOrders, useLimitlessTradingStatus } from "@/hooks/useLimitlessOrder";
import { showErrorNotification, showSuccessNotification } from "@/components/ui/notification";
import {
  CancelOrderButton,
  FillBar,
  MarketName,
  OrdersLoading,
  OrdersState,
  RecordTable,
  SideTag,
  type RecordColumn,
} from "@/components/ui/modal/ordersUi";

const COLUMNS: RecordColumn[] = [
  { key: "side", label: "Side", card: false },
  { key: "price", label: "Price", num: true },
  { key: "filled", label: "Filled", hint: "Shares filled / ordered" },
  { key: "placed", label: "Placed", muted: true },
];

function age(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(t).toLocaleDateString(undefined, { dateStyle: "medium" });
}

export function LimitlessOpenOrders({ onNavigate }: { onNavigate: (href: string) => void }) {
  const { data: orders = [], isLoading, error } = useLimitlessOpenOrders();
  const { data: status } = useLimitlessTradingStatus();
  const cancel = useLimitlessCancelOrders();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const canCancel = status?.configured === true && status.mode !== "disabled";

  const onCancel = async (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setBusyId(id);
    try {
      await cancel.mutateAsync([id]);
      showSuccessNotification("Order cancelled", "Your Limitless order is off the book.");
    } catch (e) {
      showErrorNotification("Couldn't cancel", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusyId(null);
      setConfirmId(null);
    }
  };

  if (isLoading) return <OrdersLoading label="Loading open orders" />;
  if (error) {
    return (
      <OrdersState icon="error" title="Couldn't load this list">
        <p className="rx-help rx-help--error">Failed to load Limitless orders. Please try again.</p>
      </OrdersState>
    );
  }
  if (orders.length === 0) {
    return (
      <OrdersState icon="trades" title="No open orders">
        <p>Limit orders you place on Limitless show here until they fill or you cancel them.</p>
      </OrdersState>
    );
  }

  return (
    <RecordTable
      label="Limitless open orders"
      actionLabel={canCancel ? "Actions" : undefined}
      columns={COLUMNS}
      rows={orders.map((o) => {
        const href = `/rexmarkets/limitless/${encodeURIComponent(o.marketSlug)}`;
        const isBuy = o.side === "BUY";
        const tone = o.outcome === "Yes" ? "up" : o.outcome === "No" ? "down" : isBuy ? "up" : "down";
        const side = (
          <SideTag tone={tone}>
            {isBuy ? "Buy" : "Sell"} {o.outcome ?? ""}
          </SideTag>
        );
        return {
          key: o.id,
          market: (
            <MarketName
              title={o.market}
              sub={o.outcome ?? undefined}
              venue="limitless"
              href={href}
              onNavigate={() => onNavigate(href)}
            />
          ),
          tag: side,
          cells: {
            side,
            price: `${(o.price * 100).toFixed(1).replace(/\.0$/, "")}¢`,
            filled: <FillBar filled={Math.max(0, o.originalSize - o.remainingSize)} total={o.originalSize} />,
            placed: age(o.createdAt),
          },
          action: canCancel ? (
            <CancelOrderButton
              confirming={confirmId === o.id}
              busy={busyId === o.id}
              disabled={!!busyId && busyId !== o.id}
              onClick={() => void onCancel(o.id)}
              marketLabel={o.market}
            />
          ) : undefined,
        };
      })}
    />
  );
}
