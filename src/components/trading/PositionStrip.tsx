"use client";
/**
 * "Your position" in the coin a swap card is about: what is held from RaptorX trades and how it is
 * doing, on one line that opens to the details and the latest trades. Nothing is shown for a coin
 * the user never traded here. Styles: styles/pages/trading.css (.rx-pos).
 */
import { useId, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, ChevronDown, ExternalLink } from "lucide-react";
import { usePosition } from "@/hooks/trading/usePnl";
import { hrefForOrders } from "@/lib/appRoutes";
import { dayText, pctText, pnlText, priceText, shortAmount, toneOf, usdText, whenText } from "./tradeUi";

const LATEST = 3;

export function PositionStrip({ token }: { token: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { data } = usePosition(token);
  if (!data) return null;
  const { position: p, trades } = data;
  const closed = p.status === "closed";
  // open: how what is held is doing; closed: how it ended
  const pnl = closed ? p.realizedPnlUsd : p.unrealizedPnlUsd;
  const pct = closed ? p.totalPnlPct : p.unrealizedPnlUsd != null && p.costBasisUsd > 0 ? (p.unrealizedPnlUsd / p.costBasisUsd) * 100 : null;
  const facts: [string, string | null, ("up" | "down")?][] = [
    ["Holding", closed ? null : `${shortAmount(p.holding.amount)} ${p.token.symbol}`],
    [closed ? "Average buy price" : "Average cost", priceText(p.avgEntryPriceUsd)],
    ["Price now", priceText(p.currentPriceUsd)],
    ["Value", closed ? null : usdText(p.currentValueUsd)],
    ["Invested", usdText(p.investedUsd)],
    ["Unrealized", closed ? null : pnlText(p.unrealizedPnlUsd), toneOf(p.unrealizedPnlUsd)],
    ["Realized", p.sells > 0 ? pnlText(p.realizedPnlUsd) : null, toneOf(p.realizedPnlUsd)],
    ["Trades", `${p.buys} ${p.buys === 1 ? "buy" : "buys"} · ${p.sells} ${p.sells === 1 ? "sell" : "sells"}`],
  ];
  return (
    <section className={clsx("rx-well rx-pos", open && "is-open")} aria-label={`Your position in ${p.token.symbol}`}>
      <button type="button" className="rx-pos__bar" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen((v) => !v)}>
        <span className="rx-eyebrow">{closed ? "Position closed" : "Your position"}</span>
        <span className="rx-pos__sum rx-num">
          {closed ? null : (
            <span className="rx-pos__held">
              {shortAmount(p.holding.amount)} {p.token.symbol}
            </span>
          )}
          {pnl != null ? (
            <b className={toneOf(pnl)}>
              {pnlText(pnl)}
              {pct != null ? ` (${pctText(pct)})` : ""}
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
