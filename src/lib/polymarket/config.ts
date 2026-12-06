/**
 * Polymarket constants for the 2026 rebuild (Polygon 137; docs.polymarket.com/resources/contracts, saved
 * 2026-12-05). Collateral is pUSD (USDC.e is no longer what trades settle in).
 */
export const POLYGON_CHAIN_ID = 137;
export const PUSD_ADDRESS = "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB" as const;
export const PUSD_DECIMALS = 6;
/** Conditional Tokens (V1 markets' outcome tokens). */
export const CTF_ADDRESS = "0x4D97DCd97eC945f40cF65F87097ACe5EA0476045" as const;
/** V1 neg-risk markets also need pUSD + outcome-token approvals for this adapter (setupTradingApprovals skips it). */
export const NEG_RISK_ADAPTER_ADDRESS = "0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296" as const;
/** USDC on Base: where deposits come from and withdrawals go (RaptorX's main network). */
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;
export const BASE_CHAIN_ID = 8453;
/** Bridge minimum from Base ("Deposits below the minimum will not be processed"). */
export const POLYMARKET_MIN_DEPOSIT_USD = 2;

export const POLYMARKET_BRIDGE_API = "https://bridge.polymarket.com";

/** RaptorX's builder code (polymarket.com → Settings → Builders): signed into every order for attribution. */
export function polymarketBuilderCode(): `0x${string}` | undefined {
  const v = (process.env.NEXT_PUBLIC_POLYMARKET_BUILDER_CODE ?? "").trim();
  return /^0x[0-9a-fA-F]{64}$/.test(v) ? (v as `0x${string}`) : undefined;
}
