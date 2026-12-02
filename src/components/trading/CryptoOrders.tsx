"use client";
/**
 * The "Crypto" venue of My orders and positions: Base tokens traded through 0x with the RaptorX
 * wallet. Positions · History (buys and sells) · Withdrawals, with the same table, cards and states
 * as the prediction venues (components/ui/modal/ordersUi).
 */
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { ExternalLink, X } from "lucide-react";
import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { findPayToken, type Position, type Trade, type TradeStatus } from "@/lib/contracts/trading";
import type { Withdrawal } from "@/lib/contracts/withdraw";
import { usePnl } from "@/hooks/trading/usePnl";
import { useTradeHistory } from "@/hooks/trading/useSwap";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { useWithdrawals } from "@/hooks/trading/useWithdraw";
import { TradingApiError } from "@/lib/trading/client";
import { hrefForExchange } from "@/lib/appRoutes";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import {
  BusyLabel,
  MarketName,
  OrdersLoading,
  OrdersState,
  RecordTable,
  RxToggle,
  SideTag,
  StatusBadge,
  statusTone,
  type RecordColumn,
  type SummaryItem,
} from "@/components/ui/modal/ordersUi";
import { TokenMark, pctText, pnlText, priceText, shortAddress, shortAmount, toneOf, tokenLogo, usdText, whenText } from "./tradeUi";

export type CryptoView = "positions" | "trades" | "withdrawals";

/** The summary strip and the Positions count, while the Crypto venue is on screen. */
export function useCryptoOrders(enabled: boolean): { summary: SummaryItem[]; openPositions: number | null } {
  const { ready, authenticated } = usePrivy();
  const on = enabled && ready && authenticated;
  const pnl = usePnl("all", { enabled: on });
  const wallet = useTradingWallet({ enabled: on });
  if (!on) return { summary: [], openPositions: null };
  const t = pnl.data?.totals;
  const b = wallet.balances;
  // ETH plus the other pay tokens (USDC, WETH), found by address
  const cash = b
    ? (b.native.valueUsd ?? 0) + b.tokens.reduce((sum, t) => sum + (findPayToken(t.token.address) ? (t.valueUsd ?? 0) : 0), 0)
    : undefined;
  const summary: SummaryItem[] = [];
  if (!pnl.isError) {
    summary.push(
      { key: "value", label: "Position value", value: t?.currentValueUsd ?? undefined, loading: pnl.isLoading, hint: "Current value of what you hold from RaptorX trades" },
      { key: "pnl", label: "Unrealized P&L", value: t?.unrealizedPnlUsd ?? undefined, signed: true, loading: pnl.isLoading, hint: "Gain or loss on what you hold, at today's prices" },
      { key: "realized", label: "Realized P&L", value: t?.realizedPnlUsd, signed: true, loading: pnl.isLoading, hint: "Gain or loss on what you sold, fees included" },
    );
  }
  if (!wallet.error) {
    summary.push({ key: "cash", label: "Cash available", value: cash, loading: !b, hint: "ETH, USDC and WETH in your RaptorX wallet on Base" });
  }
  return { summary, openPositions: t ? t.openPositions : null };
}

/** The selected list of the Crypto venue. */
export function CryptoOrdersPanel({
  view,
  token,
  onTokenClear,
  onNavigate,
}: {
  view: CryptoView;
  /** History of one coin only (?token=) */
  token?: string | null;
  onTokenClear?: () => void;
  /** Open a page of the site (the popup closes first) */
  onNavigate: (href: string) => void;
}) {
  const { ready, authenticated, login } = usePrivy();
  if (!ready) return <OrdersLoading label="Loading your account" />;
  if (!authenticated) {
    return (
      <OrdersState
        icon="wallet"
        title="Log in to see your Base trades"
        actions={
          <button type="button" className="rx-btn rx-btn--primary" onClick={() => login()}>
            Log in
          </button>
        }
      >
        <p>Buys, sells and withdrawals of your RaptorX wallet. Log in with email or a wallet.</p>
      </OrdersState>
    );
  }
  if (view === "positions") return <Positions onNavigate={onNavigate} />;
  if (view === "withdrawals") return <Withdrawals onNavigate={onNavigate} />;
  return <History token={token ?? null} onTokenClear={onTokenClear} onNavigate={onNavigate} />;
}

/* ---------------- shared ---------------- */

const errorText = (err: unknown) => (err instanceof TradingApiError ? err.message : "Try again in a moment.");

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <OrdersState
      icon="error"
      title="Couldn't load this list"
      actions={
        <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={onRetry}>
          Try again
        </button>
      }
    >
      <p className="rx-help rx-help--error">{errorText(error)}</p>
    </OrdersState>
  );
}

function More({ query, what }: { query: Pick<UseInfiniteQueryResult, "hasNextPage" | "isFetchingNextPage" | "fetchNextPage" | "isFetchNextPageError">; what: string }) {
  if (!query.hasNextPage) return null;
  return (
    <div className="o-more">
      <button
        type="button"
        className="rx-btn rx-btn--secondary rx-btn--s"
        onClick={() => void query.fetchNextPage()}
        disabled={query.isFetchingNextPage}
        aria-busy={query.isFetchingNextPage || undefined}
      >
        <BusyLabel busy={query.isFetchingNextPage} busyText="Loading…">
          Show older {what}
        </BusyLabel>
      </button>
      {query.isFetchNextPageError ? <span className="rx-help rx-help--error">That didn&apos;t load. Try again.</span> : null}
    </div>
  );
}

const STATUS: Record<TradeStatus, string> = { confirmed: "Confirmed", pending: "Pending", failed: "Failed" };
const Status = ({ status, title }: { status: TradeStatus; title?: string | null }) => (
  <span title={title ?? undefined}>
    <StatusBadge tone={statusTone(status)}>{STATUS[status]}</StatusBadge>
  </span>
);

const Scan = ({ href, what }: { href: string; what: string }) => (
  <a className="rx-btn rx-btn--secondary rx-btn--s" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${what} on BaseScan`}>
    BaseScan
    <ExternalLink className="size-3" aria-hidden="true" />
  </a>
);

function TokenName({ token, onNavigate, sub }: { token: Position["token"]; onNavigate: (href: string) => void; sub?: ReactNode }) {
  const href = hrefForScreenerToken("base", token.address);
  return (
    <MarketName
      icon={<TokenMark symbol={token.symbol} logo={tokenLogo(token)} />}
      title={`$${token.symbol}`}
      sub={sub ?? (token.name !== token.symbol ? token.name : "Base")}
      href={href}
      onNavigate={() => onNavigate(href)}
    />
  );
}

const exchangeAction = (onNavigate: (href: string) => void) => (
  <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={() => onNavigate(hrefForExchange())}>
    Open the Exchange
  </button>
);

/* ---------------- positions ---------------- */

const POSITION_COLUMNS: RecordColumn[] = [
  { key: "holding", label: "Holding", num: true, card: "half" },
  { key: "value", label: "Value", num: true, card: "half" },
  { key: "entry", label: "Avg cost", num: true, card: "half", hint: "Average price you paid, fees included" },
  { key: "price", label: "Price", num: true, card: "half" },
  { key: "pnl", label: "Total P&L", num: true, card: "full", hint: "Realized and unrealized, fees included" },
  { key: "trades", label: "Trades", muted: true, card: false },
];

function Positions({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [closed, setClosed] = useState(false);
  const { data, isLoading, isError, error, refetch } = usePnl("all");
  if (isLoading) return <OrdersLoading label="Loading your positions" />;
  if (isError && !data) return <Failed error={error} onRetry={() => void refetch()} />;
  const all = data?.positions ?? [];
  const hasClosed = all.some((p) => p.status === "closed");
  const rows = all.filter((p) => closed || p.status === "open");
  const toggle = hasClosed ? (
    <div className="o-tools">
      <RxToggle checked={closed} onChange={setClosed} label="Show closed positions" />
    </div>
  ) : null;
  if (!rows.length) {
    return (
      <>
        {toggle}
        <OrdersState icon="positions" title={hasClosed ? "No open positions" : "No positions yet"} actions={exchangeAction(onNavigate)}>
          <p>Coins you buy on RaptorX show here with your average cost and profit or loss.</p>
        </OrdersState>
      </>
    );
  }
  return (
    <>
      {toggle}
      <RecordTable
        label="Crypto positions"
        marketLabel="Coin"
        actionLabel="Actions"
        columns={POSITION_COLUMNS}
        rows={rows.map((p) => {
          const tone = toneOf(p.totalPnlUsd);
          return {
            key: p.token.address,
            market: <TokenName token={p.token} onNavigate={onNavigate} />,
            tag: p.status === "closed" ? <StatusBadge tone="neutral">Closed</StatusBadge> : undefined,
            cells: {
              holding: p.status === "closed" ? "Closed" : shortAmount(p.holding.amount),
              value: p.status === "closed" ? "—" : (usdText(p.currentValueUsd) ?? "—"),
              entry: priceText(p.avgEntryPriceUsd) ?? "—",
              price: priceText(p.currentPriceUsd) ?? "—",
              pnl:
                p.totalPnlUsd == null ? (
                  "—"
                ) : (
                  <span className={tone}>
                    {pnlText(p.totalPnlUsd)}
                    {p.totalPnlPct != null ? <small className={tone}> {pctText(p.totalPnlPct)}</small> : null}
                  </span>
                ),
              trades: `${p.buys} ${p.buys === 1 ? "buy" : "buys"}, ${p.sells} ${p.sells === 1 ? "sell" : "sells"}`,
            },
            action: (
              <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={() => onNavigate(hrefForExchange({ to: p.token.address }))}>
                Trade
              </button>
            ),
          };
        })}
      />
    </>
  );
}

/* ---------------- buys and sells ---------------- */

const TRADE_COLUMNS: RecordColumn[] = [
  { key: "side", label: "Side", card: false },
  { key: "amount", label: "Amount", num: true, card: "half" },
  { key: "total", label: "Paid / received", num: true, card: "half" },
  { key: "price", label: "Price", num: true },
  { key: "fee", label: "Fee", num: true },
  { key: "points", label: "Points", num: true },
  { key: "status", label: "Status", card: false },
  { key: "time", label: "Time", muted: true, card: "full" },
];

function History({ token, onTokenClear, onNavigate }: { token: string | null; onTokenClear?: () => void; onNavigate: (href: string) => void }) {
  const q = useTradeHistory(token ?? undefined);
  const trades = q.data?.pages.flatMap((p) => p.trades) ?? [];
  const symbol = token ? (trades[0]?.token.symbol ?? shortAddress(token)) : null;
  const chip = token ? (
    <div className="o-tools">
      <button type="button" className="rx-chip is-active" onClick={onTokenClear} aria-label={`Showing ${symbol} only. Show every coin`}>
        {trades[0] ? `$${symbol}` : symbol}
        <X className="size-3" aria-hidden="true" />
      </button>
    </div>
  ) : null;
  if (q.isLoading) return <OrdersLoading label="Loading your trades" />;
  if (q.isError && !q.data) return <Failed error={q.error} onRetry={() => void q.refetch()} />;
  if (!trades.length) {
    return (
      <>
        {chip}
        <OrdersState icon="trades" title={token ? "No trades in this coin" : "No trades yet"} actions={token ? undefined : exchangeAction(onNavigate)}>
          <p>Every buy and sell you make on RaptorX shows here, newest first.</p>
        </OrdersState>
      </>
    );
  }
  return (
    <>
      {chip}
      <RecordTable
        label="Crypto trades"
        marketLabel="Coin"
        actionLabel="Actions"
        columns={TRADE_COLUMNS}
        rows={trades.map((t) => tradeRow(t, onNavigate))}
      />
      <More query={q} what="trades" />
    </>
  );
}

function tradeRow(t: Trade, onNavigate: (href: string) => void) {
  const side = <SideTag tone={t.status === "failed" ? "neutral" : t.side === "buy" ? "up" : "down"}>{t.side === "buy" ? "BUY" : "SELL"}</SideTag>;
  const status = <Status status={t.status} />;
  const done = t.status === "confirmed";
  return {
    key: t.id,
    market: <TokenName token={t.token} onNavigate={onNavigate} />,
    // the card's head shows the status only when it isn't the usual one
    tag: done ? side : status,
    cells: {
      side,
      amount: `${shortAmount(t.tokenAmount.amount)} ${t.token.symbol}`,
      total: (
        <>
          {shortAmount(t.payAmount.amount)} {t.payToken.symbol}
          {t.valueUsd != null ? <small> {usdText(t.valueUsd)}</small> : null}
        </>
      ),
      price: priceText(t.priceUsd) ?? "—",
      fee: done ? (usdText(t.feeUsd) ?? "—") : "—",
      points: t.pointsAwarded > 0 ? <span className="o-pts">+{t.pointsAwarded.toLocaleString("en-US")}</span> : "—",
      status,
      time: whenText(t.createdAt),
    },
    action: <Scan href={t.explorerUrl} what={`${t.side === "buy" ? "Buy" : "Sell"} of ${t.token.symbol}`} />,
  };
}

/* ---------------- withdrawals ---------------- */

const WITHDRAWAL_COLUMNS: RecordColumn[] = [
  { key: "amount", label: "Amount", num: true, card: "half" },
  { key: "value", label: "Value", num: true, card: "half" },
  { key: "to", label: "Sent to", num: true, card: "half" },
  { key: "fee", label: "Network fee", num: true, card: "half" },
  { key: "status", label: "Status", card: false },
  { key: "time", label: "Time", muted: true, card: "full" },
];

function Withdrawals({ onNavigate: _ }: { onNavigate: (href: string) => void }) {
  const q = useWithdrawals();
  const list = q.data?.pages.flatMap((p) => p.withdrawals) ?? [];
  if (q.isLoading) return <OrdersLoading label="Loading your withdrawals" />;
  if (q.isError && !q.data) return <Failed error={q.error} onRetry={() => void q.refetch()} />;
  if (!list.length) {
    return (
      <OrdersState icon="wallet" title="No withdrawals yet">
        <p>What you send out of your RaptorX wallet shows here, with its status on Base.</p>
      </OrdersState>
    );
  }
  return (
    <>
      <RecordTable
        label="Withdrawals"
        marketLabel="Asset"
        actionLabel="Actions"
        columns={WITHDRAWAL_COLUMNS}
        rows={list.map((w) => withdrawalRow(w))}
      />
      <More query={q} what="withdrawals" />
    </>
  );
}

function withdrawalRow(w: Withdrawal) {
  const status = <Status status={w.status} title={w.failureReason} />;
  return {
    key: w.id,
    market: (
      <MarketName
        icon={<TokenMark symbol={w.token.symbol} logo={tokenLogo(w.token)} />}
        title={w.token.symbol}
        sub={`from ${shortAddress(w.from)}`}
      />
    ),
    tag: status,
    cells: {
      amount: (
        <>
          {shortAmount(w.amount.amount)} {w.token.symbol}
          {w.received && w.received.raw !== w.amount.raw ? <small> {shortAmount(w.received.amount)} arrived</small> : null}
        </>
      ),
      value: usdText(w.valueUsd) ?? "—",
      to: <span title={w.to}>{shortAddress(w.to)}</span>,
      fee: w.networkFeeWei ? `${shortAmount(weiToEth(w.networkFeeWei))} ETH` : "—",
      status,
      time: whenText(w.createdAt),
    },
    action: <Scan href={w.explorerUrl} what={`Withdrawal of ${w.token.symbol}`} />,
  };
}

/** Wei as an exact ETH decimal string. */
function weiToEth(wei: string): string {
  const s = wei.padStart(19, "0");
  return `${s.slice(0, -18)}.${s.slice(-18)}`.replace(/\.?0+$/, "") || "0";
}
