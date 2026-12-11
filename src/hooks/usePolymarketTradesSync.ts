"use client";

import { useEffect, useRef, useContext } from "react";
import { TradingContext } from "@/providers/TradingProvder";
import { useWalletTrades, type PolymarketTrade } from "@/hooks/useTrades";

/**
 * Syncs the user's Polymarket trades to our backend for dashboard volume. Reads the Polymarket wallet's public
 * trade history (Data API), so it needs no trading session. Each trade is sent with the wallet as its
 * participant (the sync route keeps trades whose maker or taker is the wallet; the Data API only lists this
 * wallet's own fills). No-op outside TradingProvider. Called from PolymarketTradingInterface.
 */
export function usePolymarketTradesSync(userId: string | null | undefined) {
  const trading = useContext(TradingContext);
  const wallet = trading?.walletAddress;
  const { data: trades = [] } = useWalletTrades(wallet, !!wallet, 200);
  const lastSynced = useRef<string>("");

  useEffect(() => {
    if (!wallet || !trades.length) return;

    const payload = JSON.stringify({
      walletAddress: wallet,
      trades: trades.map((t: PolymarketTrade) => ({
        id: t.id,
        maker_address: wallet,
        size: t.size,
        price: t.price,
        // unix seconds: the route reads a number as seconds, but a digit string as a date (invalid)
        match_time: Number(t.match_time) || t.match_time,
      })),
    });
    if (lastSynced.current === payload) return;
    lastSynced.current = payload;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (userId) headers["x-user-id"] = userId;

    fetch("/api/polymarket/trades/sync", {
      method: "POST",
      headers,
      body: payload,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (process.env.NODE_ENV !== "production" && d)
          console.log("[Polymarket] Trades synced:", d);
      })
      .catch((err) =>
        console.warn("[Polymarket] Trades sync failed:", err)
      );
  }, [wallet, userId, trades]);
}
