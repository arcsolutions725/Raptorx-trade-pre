"use client";
/**
 * "Your position" in the coin a swap card is about: live PnL of the current round on the bar,
 * and earlier rounds of that coin in the dropdown. Nothing is shown for a coin the user never
 * traded here. Styles: styles/pages/trading.css (.rx-pos).
 */
import { useId, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { formatUnits } from "viem";
import { ArrowRight, ChevronDown, ExternalLink } from "lucide-react";
import { usePosition } from "@/hooks/trading/usePnl";
import { hrefForOrders } from "@/lib/appRoutes";
import type { Position } from "@/lib/contracts/trading";
import { dayText, pctText, pnlText, priceText, shortAmount, toneOf, usdText, whenText } from "./tradeUi";

const LATEST = 3;

function unitsOf(raw: bigint, decimals: number): number {
  return Number(formatUnits(raw, decimals));
}

/** Live mark of the coins still held, using the ticket's wallet balance and price when they are known. */
function livePreview(
  p: Position,
  heldRaw: string | null | undefined,
  livePriceUsd: number | null | undefined,
): {
  open: boolean;
  holdingRaw: bigint;
  holdingAmount: string;
  priceUsd: number | null;
  costBasisUsd: number | null;
  valueUsd: number | null;
  pnlUsd: number | null;
  pct: number | null;
} {
  const tracked = BigInt(p.holding.raw || "0");
  const wallet = heldRaw == null || heldRaw === "" ? null : BigInt(heldRaw);
  const priceUsd = livePriceUsd ?? p.currentPriceUsd;
  const decimals = p.holding.decimals;

  if (tracked > BigInt(0) && p.status === "open") {
    const holdingRaw = wallet != null && wallet < tracked ? wallet : tracked;
    const heldUnits = unitsOf(holdingRaw, decimals);
    const trackedUnits = unitsOf(tracked, decimals);
    const costBasisUsd = trackedUnits > 0 ? p.costBasisUsd * (heldUnits / trackedUnits) : p.costBasisUsd;
    const valueUsd = priceUsd == null ? p.currentValueUsd : heldUnits * priceUsd;
    const pnlUsd = valueUsd == null ? p.unrealizedPnlUsd : valueUsd - costBasisUsd;
    const pct = pnlUsd != null && costBasisUsd > 0 ? (pnlUsd / costBasisUsd) * 100 : null;
    return {
      open: holdingRaw > BigInt(0),
      holdingRaw,
      holdingAmount: formatUnits(holdingRaw, decimals),
      priceUsd,
      costBasisUsd,
      valueUsd,
      pnlUsd,
      pct,
    };
  }

  // Wallet still holds the coin after the last RaptorX round closed: mark that bag live.
  if (wallet != null && wallet > BigInt(0)) {
    const heldUnits = unitsOf(wallet, decimals);
    const costBasisUsd = p.avgEntryPriceUsd != null ? heldUnits * p.avgEntryPriceUsd : null;
    const valueUsd = priceUsd == null ? null : heldUnits * priceUsd;
    const pnlUsd = valueUsd != null && costBasisUsd != null ? valueUsd - costBasisUsd : null;
    const pct = pnlUsd != null && costBasisUsd != null && costBasisUsd > 0 ? (pnlUsd / costBasisUsd) * 100 : null;
    return {
      open: true,
      holdingRaw: wallet,
      holdingAmount: formatUnits(wallet, decimals),
      priceUsd,
      costBasisUsd,
      valueUsd,
      pnlUsd,
      pct,
    };
  }

  return {
    open: false,
    holdingRaw: BigInt(0),
    holdingAmount: p.holding.amount,
    priceUsd,
    costBasisUsd: p.costBasisUsd,
    valueUsd: p.currentValueUsd,
    pnlUsd: p.realizedPnlUsd,
    pct: p.totalPnlPct,
  };
}

export function PositionStrip({
  token,
  heldRaw,
  priceUsd,
}: {
  token: string;
  /** Wallet balance of this coin, when the swap ticket already knows it. */
  heldRaw?: string | null;
  /** Live USD price of this coin, when the swap ticket already knows it. */
  priceUsd?: number | null;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { data } = usePosition(token);
  if (!data) return null;
  const { position: p, trades, pastPositions = [] } = data;
  const live = livePreview(p, heldRaw, priceUsd);
  const closed = !live.open;
  const heldUnits = live.holdingRaw > BigInt(0) ? unitsOf(live.holdingRaw, p.holding.decimals) : 0;
  const avgCost = live.costBasisUsd != null && heldUnits > 0 ? live.costBasisUsd / heldUnits : p.avgEntryPriceUsd;
  const past = live.open && p.status === "closed" ? [p, ...pastPositions] : pastPositions;
  const facts: [string, string | null, ("up" | "down")?][] = [
    ["Holding", closed ? null : `${shortAmount(live.holdingAmount)} ${p.token.symbol}`],
    [closed ? "Average buy price" : "Average cost", priceText(closed ? p.avgEntryPriceUsd : avgCost)],
    ["Price now", priceText(live.priceUsd)],
    ["Value", closed ? null : usdText(live.valueUsd)],
    ["Invested", usdText(closed ? p.investedUsd : live.costBasisUsd)],
    ["Unrealized", closed ? null : pnlText(live.pnlUsd), toneOf(live.pnlUsd)],
    ["Realized", (closed || p.status === "open") && p.sells > 0 ? pnlText(p.realizedPnlUsd) : null, toneOf(p.realizedPnlUsd)],
    ["Trades", `${p.buys} ${p.buys === 1 ? "buy" : "buys"} · ${p.sells} ${p.sells === 1 ? "sell" : "sells"}`],
  ];
  return (
    <section className={clsx("rx-well rx-pos", open && "is-open")} aria-label={`Your position in ${p.token.symbol}`}>
      <button type="button" className="rx-pos__bar" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen((v) => !v)}>
        <span className="rx-eyebrow">{closed ? "Position closed" : "Your position"}</span>
        <span className="rx-pos__sum rx-num">
          {closed ? null : (
            <span className="rx-pos__held">
              {shortAmount(live.holdingAmount)} {p.token.symbol}
            </span>
          )}
          {live.pnlUsd != null ? (
            <b className={toneOf(live.pnlUsd)}>
              {pnlText(live.pnlUsd)}
              {live.pct != null ? ` (${pctText(live.pct)})` : ""}
            </b>
          ) : null}
        </span>
        <ChevronDown className="rx-pos__chev size-4" aria-hidden="true" />
      </button>
      <div className="rx-pos__more" id={`${id}-more`} hidden={!open}>
        <dl className="rx-pos__facts">
          {facts.map(([k, v, tone]) =>
            v == null ? null : (
              <div key={k}>
                <dt>{k}</dt>
                <dd className={clsx("rx-num", tone)}>{v}</dd>
              </div>
            ),
          )}
        </dl>
        {past.length ? (
          <>
            <span className="rx-eyebrow">Past positions</span>
            <ul className="rx-pos__past" aria-label={`Past ${p.token.symbol} positions`}>
              {past.map((item) => (
                <li key={`${item.firstTradeAt}-${item.lastTradeAt}`}>
                  <span>
                    {dayText(item.firstTradeAt)}
                    {item.lastTradeAt !== item.firstTradeAt ? ` – ${dayText(item.lastTradeAt)}` : ""}
                  </span>
                  <b className={clsx("rx-num", toneOf(item.realizedPnlUsd))}>
                    {pnlText(item.realizedPnlUsd)}
                    {item.totalPnlPct != null ? ` (${pctText(item.totalPnlPct)})` : ""}
                  </b>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <ul className="rx-pos__trades" aria-label={`Latest ${p.token.symbol} trades`}>
          {trades.slice(0, LATEST).map((t) => (
            <li key={t.id}>
              <span className={t.status === "failed" ? "is-off" : t.side === "buy" ? "up" : "down"}>
                {t.status === "failed" ? "Failed" : t.status === "pending" ? "Pending" : t.side === "buy" ? "Bought" : "Sold"}
              </span>
              <span className="rx-num rx-pos__amt">
                {shortAmount(t.tokenAmount.amount)} {t.token.symbol}
                {t.valueUsd != null ? ` · ${usdText(t.valueUsd)}` : ""}
              </span>
              <a href={t.explorerUrl} target="_blank" rel="noopener noreferrer" title={`${whenText(t.createdAt)} · View on BaseScan`}>
                {dayText(t.createdAt)}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
        <Link className="rx-pos__all" href={hrefForOrders({ venue: "crypto", view: "history", token: p.token.address })}>
          All {p.token.symbol} trades
          <ArrowRight className="size-3" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
