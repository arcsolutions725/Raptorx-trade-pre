"use client";
/**
 * Body of the public PnL card page (the link people post on X): the card's image and a button to
 * RaptorX, in the site's frame. Nothing private is shown: the card holds no wallet address.
 */
import Link from "next/link";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { TRADING_API } from "@/lib/contracts/trading";
import { usePublicCard } from "@/hooks/trading/usePnl";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import "@/styles/pages/portfolio.css";
import "@/styles/pages/hub.css";

export default function PnlCardView({ id }: { id: string }) {
  const { data: card, isLoading, error, refetch } = usePublicCard(id);
  const gone = !card && (!error || error.status === 404);

  const pct = card ? `${card.pnlPct >= 0 ? "+" : ""}${card.pnlPct.toFixed(2)}%` : "";
  const what = card?.token ? `$${card.token.symbol}` : "their portfolio";
  const when = !card || card.period === "ALL" ? "all time" : `the last ${card.period}`;
  // Same referral link format as the referral page (?referralcode=).
  const home = card?.referralCode ? `/?referralcode=${encodeURIComponent(card.referralCode)}` : "/";

  return (
    <div className="rx-pf-shell relative flex h-screen w-full flex-col overflow-hidden">
      <div className="shrink-0">
        <RexHeader />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="rx-pf pf-page pf-card" id="main" aria-busy={isLoading || undefined}>
          {isLoading ? (
            <div className="rx-skel pf-card__skel" role="status" aria-label="Loading the card" />
          ) : !card ? (
            <section className="rx-raised pf-empty" role={gone ? undefined : "alert"}>
              <h1 className="pf-h2">{gone ? "This card doesn't exist" : "The card didn't load"}</h1>
              <p>{gone ? "It may have been deleted by the person who shared it." : "Try again in a moment."}</p>
              {gone ? (
                <Link className="rx-btn rx-btn--primary" href="/">
                  Go to RaptorX
                </Link>
              ) : (
                <button className="rx-btn rx-btn--secondary" type="button" onClick={() => void refetch()}>
                  Try again
                </button>
              )}
            </section>
          ) : (
            <section className="rx-raised pf-card__box">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="pf-card__img"
                src={TRADING_API.pnlCardImage(card.id)}
                alt={`${card.token ? card.token.symbol : "Portfolio"} ${pct} on RaptorX`}
                width={1200}
                height={630}
              />
              <div className="pf-card__foot">
                <h1 className="pf-card__line">
                  @{card.username} is {card.result === "profit" ? "up" : "down"}{" "}
                  <span className={`rx-num ${card.result === "profit" ? "up" : "down"}`}>{pct}</span> on {what} ({when}).
                </h1>
                <div className="pf-card__acts">
                  {card.token ? (
                    <Link className="rx-btn rx-btn--secondary" href={hrefForScreenerToken("base", card.token.address)}>
                      Open ${card.token.symbol}
                    </Link>
                  ) : null}
                  <Link className="rx-btn rx-btn--primary" href={home}>
                    Trade on RaptorX
                  </Link>
                </div>
              </div>
            </section>
          )}
        </main>
        <Footer />
      </div>
    </div>
  );
}
