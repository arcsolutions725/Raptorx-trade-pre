/**
 * Whether new Kalshi buys can go through. RaptorX trades Kalshi as Solana tokens through DFlow.
 *
 * Checked 2026-12-08: DFlow answers every BUY quote with `route_not_found`, even on Kalshi's busiest
 * markets, while SELL quotes still work. DFlow's docs no longer cover prediction markets, and Jupiter's
 * prediction API lists Kalshi as "legacy" with new buys rejected (`kalshi_buys_disabled`). So buying is
 * closed upstream; holders can still sell, and redeem after a market settles.
 *
 * While buys are closed, the market page's ticket is a "Trade on Kalshi" link to the event on kalshi.com
 * (prices, the order book and the chart stay on RaptorX). People who still hold Kalshi tokens bought through
 * RaptorX also get "Sell on RaptorX": kalshi.com can't sell tokens held in a Solana wallet.
 *
 * If DFlow opens buys again, set NEXT_PUBLIC_KALSHI_BUYS_OPEN=true on Vercel and redeploy (no code change
 * needed): the full ticket comes back.
 */
export const KALSHI_BUYS_OPEN = process.env.NEXT_PUBLIC_KALSHI_BUYS_OPEN === "true";

export const KALSHI_TRADE_ON_KALSHI_TEXT =
  "Kalshi markets can't be bought on RaptorX right now. Prices and the order book here are live; place your trade on Kalshi.";

export const KALSHI_BUYS_PAUSED_TEXT =
  "Kalshi markets can't be bought on RaptorX right now. Buy on Kalshi instead; you can still sell the shares you hold here, and redeem them once a market settles.";
