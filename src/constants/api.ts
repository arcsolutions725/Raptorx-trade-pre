// Polymarket API URLs
export const RELAYER_URL = "https://relayer-v2.polymarket.com/";
export const CLOB_API_URL = "https://clob.polymarket.com";
export const GEOBLOCK_API_URL = "https://polymarket.com/api/geoblock";
export const GAMMA_API_URL = "https://gamma-api.polymarket.com";
export const POLYMARKET_PROFILE_URL = (address: string) =>
  `https://polymarket.com/${address}`;

// RPC
// polygon-rpc.com answers every request with 403 "API key disabled" since late 2026: the Polymarket wallet lookup,
// cash balance and approvals check all failed ("Please connect your wallet…") without NEXT_PUBLIC_POLYGON_RPC_URL.
export const POLYGON_RPC_URL =
  process.env.NEXT_PUBLIC_POLYGON_RPC_URL || "https://polygon-bor-rpc.publicnode.com";

/** Tried in turn after POLYGON_RPC_URL (WalletProvider), so one dead or rate-limited RPC doesn't stop Polymarket. */
export const POLYGON_RPC_FALLBACK_URLS = [
  "https://polygon-bor-rpc.publicnode.com",
  "https://polygon.drpc.org",
];

/** Base mainnet (chainId 8453) – used by Limitless */
export const BASE_RPC_URL =
  process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://mainnet.base.org";

// Remote signing endpoint
export const REMOTE_SIGNING_URL = () =>
  typeof window !== "undefined"
    ? `${window.location.origin}/api/polymarket/sign`
    : "/api/polymarket/sign";
