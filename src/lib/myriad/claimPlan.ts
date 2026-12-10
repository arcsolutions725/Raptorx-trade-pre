/**
 * Which Myriad calls turn a resolved position into collateral (pure).
 * Docs (builders/myriad-api-reference):
 * - AMM markets: POST /markets/claim {market_id, network_id} → calldata for the PredictionMarket
 *   (`claimWinnings`); a voided market needs `outcome_id`, one claim per outcome held (`claimVoidedOutcomeShares`).
 * - Order-book markets: POST /positions/redeem (resolved) or /positions/redeem-voided (voided) → { to, calldata, value }
 *   on the ConditionalTokens. /markets/claim looks the id up among AMM markets, so it must not be used for them.
 */

export type MyriadTradingModel = "amm" | "ob";

export type MyriadClaimablePosition = {
  marketId: number;
  networkId: number;
  tradingModel: MyriadTradingModel;
  voided: boolean;
  /** Outcomes with shares (voided AMM markets are claimed per outcome). */
  outcomeIdsHeld: number[];
};

export type MyriadClaimStep =
  | { kind: "amm-claim"; route: "/api/myriad/markets/claim"; body: { market_id: number; network_id: number; outcome_id?: number } }
  | { kind: "ob-redeem"; route: "/api/myriad/positions/redeem"; body: { market_id: number; network_id: number; voided: boolean } };

export function planMyriadClaim(p: MyriadClaimablePosition): MyriadClaimStep[] {
  if (!Number.isFinite(p.marketId) || p.marketId <= 0 || !Number.isFinite(p.networkId) || p.networkId <= 0) return [];
  if (p.tradingModel === "ob") {
    return [
      {
        kind: "ob-redeem",
        route: "/api/myriad/positions/redeem",
        body: { market_id: p.marketId, network_id: p.networkId, voided: p.voided },
      },
    ];
  }
  if (p.voided) {
    const ids = [...new Set(p.outcomeIdsHeld.filter((o) => Number.isInteger(o) && o >= 0))].sort((a, b) => a - b);
    return ids.map((outcome_id) => ({
      kind: "amm-claim" as const,
      route: "/api/myriad/markets/claim" as const,
      body: { market_id: p.marketId, network_id: p.networkId, outcome_id },
    }));
  }
  return [{ kind: "amm-claim", route: "/api/myriad/markets/claim", body: { market_id: p.marketId, network_id: p.networkId } }];
}

/** Contracts a claim may be sent to on BSC (calldata comes from the API; never send it anywhere else). */
export function isAllowedMyriadClaimTarget(to: string, allowed: readonly string[]): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) return false;
  const t = to.toLowerCase();
  return allowed.some((a) => a.toLowerCase() === t);
}
