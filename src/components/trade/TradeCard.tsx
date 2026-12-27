"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check, Share, X } from "lucide-react";
import { TokenMark, priceText, shortAmount } from "@/components/trading/tradeUi";
import { XLogoIcon, xPostUrl } from "@/components/ui/brandIcons";
import { useReferrals } from "@/hooks/useReferrals";
import { SoldPnlDialog } from "./SoldPnlDialog";
import { ACCOUNT_HUB, hrefForOrders } from "@/lib/appRoutes";
import { currentSite } from "@/lib/referrals/program";
import {
  TRADE_CARD_MS,
  closeTradeCard,
  showTradeCard,
  getServerTradeCard,
  getTradeCard,
  subscribeTradeCard,
  type TradeCardState,
} from "@/lib/tradeCard";
import "@/styles/pages/trade-cards.css";

/**
 * The trade confirmation card (designer PR #7, design/js/universal.js RXTrade.show, css/app.css .tc):
 * top right on desktop, above the tab bar on phones, after a buy or sell (lib/tradeCard.ts). 10 s with a
 * timer bar, paused while hovered or focused; Esc or X closes it. Share on X carries the trader's
 * referral link. Motion: opacity/transform only, the timer bar is a WAAPI scaleX.
 */

const money = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const OUT_MS = 220;

export function TradeCard() {
  const card = useSyncExternalStore(subscribeTradeCard, getTradeCard, getServerTradeCard);
  const [shown, setShown] = useState<TradeCardState | null>(null);
  const [on, setOn] = useState(false);
  const [sold, setSold] = useState<TradeCardState | null>(null);
  const { data: referrals } = useReferrals();

  // in: mount, then fade/slide in next frame · out: fade, then unmount
  useEffect(() => {
    if (card) {
      setShown(card);
      setOn(false);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)));
      return () => cancelAnimationFrame(raf);
    }
    setOn(false);
    const t = setTimeout(() => setShown(null), OUT_MS);
    return () => clearTimeout(t);
  }, [card]);

  // development only: the designer's hook name, for trying the card from the console (RXTrade.show({...}))
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as { RXTrade?: unknown }).RXTrade = { show: showTradeCard, close: closeTradeCard };
  }, []);

  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTradeCard();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [card]);

  return (
    <>
      <div className="tc-host" aria-live="polite">
        {shown ? (
          <CardBody
            key={shown.id}
            t={shown}
            on={on && card?.id === shown.id}
            onSharePnl={() => {
              setSold(shown);
              closeTradeCard();
            }}
          />
        ) : null}
      </div>
      {sold ? (
        <SoldPnlDialog
          trade={sold}
          referralCode={referrals?.code ?? ""}
          referralLink={referrals?.link ?? currentSite()}
          onClose={() => setSold(null)}
        />
      ) : null}
    </>
  );
}

function CardBody({ t, on, onSharePnl }: { t: TradeCardState; on: boolean; onSharePnl: () => void }) {
  const bar = useRef<HTMLElement>(null);
  const anim = useRef<Animation | null>(null);
  const { data: referrals } = useReferrals();
  const ref = referrals?.link ?? currentSite();

  // the timer: the bar shrinks over 10 s and the card closes when it's done
  useEffect(() => {
    const el = bar.current;
    if (!el || typeof el.animate !== "function") {
      const timer = setTimeout(closeTradeCard, TRADE_CARD_MS);
      return () => clearTimeout(timer);
    }
    const a = el.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
      duration: TRADE_CARD_MS,
      easing: "linear",
      fill: "forwards",
    });
    a.onfinish = () => closeTradeCard();
    anim.current = a;
    return () => {
      a.onfinish = null;
      a.cancel();
      anim.current = null;
    };
  }, []);

  const pause = () => anim.current?.pause();
  const resume = () => {
    const a = anim.current;
    if (!a || a.playState !== "paused") return;
    // at least 1.5 s left after the pointer leaves (design)
    const at = Number(a.currentTime ?? 0);
    if (TRADE_CARD_MS - at < 1_500) a.currentTime = TRADE_CARD_MS - 1_500;
    a.play();
  };

  const buy = t.side !== "sell";
  const filled = t.filled !== false;
  const pred = !!t.market;
  const limit = !!t.limit;
  const what = pred ? (t.outcome ?? "Yes") : (t.sym ?? "");
  const verb = limit ? (buy ? "Buy" : "Sell") : filled ? (buy ? "Bought" : "Sold") : "Order for";
  const kicker = limit
    ? `${buy ? "Buy" : "Sell"} limit opened · on RaptorX`
    : `${buy ? "Buy" : "Sell"} ${filled ? "filled" : "order placed"} · on RaptorX`;
  const qty = t.qty != null ? shortAmount(String(t.qty)) : null;
  const price = priceText(t.price ?? null);
  const sub = limit
    ? [t.target, t.expiry ? `expires in ${t.expiry}` : null].filter(Boolean).join(" · ")
    : pred
      ? t.market
      : [qty && `${qty} ${t.sym}`, price && `at ${price}`].filter(Boolean).join(" ");
  const said = limit
    ? `Just opened a ${buy ? "buy" : "sell"} limit on $${t.sym} on RaptorX`
    : pred
      ? filled
        ? `Just ${buy ? "bought" : "sold"} ${what} on "${t.market}" on RaptorX`
        : `Just placed a ${what} order on "${t.market}" on RaptorX`
      : `Just ${buy ? "bought" : "sold"} $${t.sym} on RaptorX`;
  const viewHref = limit
    ? hrefForOrders({ venue: "crypto", view: "open", token: t.address })
    : pred
      ? hrefForOrders({ venue: t.venue, view: "positions" })
      : ACCOUNT_HUB.portfolio;
  // Designer PR #9: a crypto sell with the average buy price offers the realized PNL card.
  // Without buyPrice, and on every prediction sell, the card keeps Share on X.
  const sharePnl = !buy && !pred && filled && (t.buyPrice ?? 0) > 0 && t.price != null && t.qty != null;

  return (
    <div
      className={`tc tc--${buy ? "buy" : "sell"}${on ? " is-on" : ""}`}
      role="status"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume();
      }}
    >
      <div className="tc__top">
        <span className="tc__ico">
          {pred ? (
            <span className={`tc__pred tc__pred--${/^no$/i.test(what) ? "no" : "yes"}`}>{what.slice(0, 3)}</span>
          ) : (
            <TokenMark symbol={t.sym ?? "?"} logo={t.logo} className="tc__tok" />
          )}
          <i className="tc__side" aria-hidden="true">
            <Check className="size-2.5" strokeWidth={3} />
          </i>
        </span>
        <div className="tc__txt">
          <span className="tc__k">{kicker}</span>
          <b>
            {limit && (t.levels ?? 1) > 1 ? (
              <>
                {t.levels} limit {buy ? "buys" : "sells"} · <span className="rx-num">{money(t.usd)}</span> of {what}
              </>
            ) : (
              <>
                {verb} <span className="rx-num">{money(t.usd)}</span> of {what}
              </>
            )}
          </b>
          {sub ? <span className="rx-num">{sub}</span> : null}
        </div>
        <button className="rx-icon-btn tc__x" type="button" aria-label="Close" onClick={closeTradeCard}>
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="tc__acts">
        {sharePnl ? (
          <button className="rx-btn rx-btn--primary rx-btn--s" type="button" onClick={onSharePnl}>
            <Share className="size-3.5" aria-hidden="true" />
            Share PNL card
          </button>
        ) : (
          <a
            className="rx-btn rx-btn--secondary rx-btn--s"
            href={xPostUrl(`${said}\n\nTrade with me: ${ref}`)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <XLogoIcon size={13} />
            Share on X
          </a>
        )}
        <Link className="rx-btn rx-btn--secondary rx-btn--s" href={viewHref} onClick={closeTradeCard}>
          {limit ? "View orders" : pred ? "View position" : "View portfolio"}
        </Link>
      </div>
      <span className="tc__time" aria-hidden="true">
        <i ref={bar} />
      </span>
    </div>
  );
}
