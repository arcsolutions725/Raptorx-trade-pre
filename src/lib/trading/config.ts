/**
 * Server-side settings for trading: 0x key, RaptorX swap fee, Base RPC, and
 * the fixed contract addresses swaps may use. Server only: never import this
 * from a client component (it reads secrets).
 */
import { getAddress, isAddress } from "viem";
import { ALLOWANCE_HOLDER_ADDRESS, WETH_BASE_ADDRESS, type Address } from "@/lib/contracts/trading";

if (typeof window !== "undefined") {
  throw new Error("src/lib/trading/config.ts is server-only");
}

/**
 * 0x AllowanceHolder on Base: the only contract a swap transaction may call
 * and the only spender an approval may name. Pinned so that a wrong or
 * tampered 0x response can't send a user's funds anywhere else (zeroex.ts
 * also decodes the calldata). https://0x.org/docs/introduction/0x-cheat-sheet
 */
export const ALLOWANCE_HOLDER: Address = ALLOWANCE_HOLDER_ADDRESS;

/** Wrapped ETH on Base: its DexScreener price is the ETH price. */
export const WETH_BASE: Address = WETH_BASE_ADDRESS;

/** A firm quote is valid for this long; then the UI asks for a new one. */
export const QUOTE_TTL_SECONDS = 30;

export function zeroExApiKey(): string | null {
  return process.env.ZEROX_API_KEY?.trim() || null;
}

export interface FeeConfig {
  bps: number;
  recipient: Address;
}

let feeWarned = false;

/**
 * The RaptorX fee, or null when none is configured. A fee needs both
 * SWAP_FEE_BPS (1..300) and SWAP_FEE_RECIPIENT (a Base 0x address).
 */
export function swapFeeConfig(): FeeConfig | null {
  const bps = Number(process.env.SWAP_FEE_BPS ?? "0");
  const recipient = process.env.SWAP_FEE_RECIPIENT?.trim() ?? "";
  if (!Number.isInteger(bps) || bps <= 0) return null;
  if (bps > 300) {
    // Guard against a typo such as 1000 (10%) reaching users.
    throw new Error("SWAP_FEE_BPS is above 300 (3%); refusing to quote");
  }
  if (!isAddress(recipient, { strict: false })) {
    if (!feeWarned) {
      console.warn("[trading] SWAP_FEE_RECIPIENT is not a Base 0x address: no RaptorX fee is charged");
      feeWarned = true;
    }
    return null;
  }
  return { bps, recipient: getAddress(recipient) };
}

/** Server-side Base RPC. BASE_RPC_URL is preferred: it is never sent to browsers. */
export function baseRpcUrl(): string {
  return (
    process.env.BASE_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_BASE_RPC_URL?.trim() ||
    "https://mainnet.base.org"
  );
}

/**
 * Public URL of the site that shows shared PnL cards (no trailing slash).
 * PNL_SHARE_BASE_URL wins; else the deployment serving the card (Vercel's
 * VERCEL_PROJECT_PRODUCTION_URL: raptorx.trade live, the staging address on
 * staging), so a card shared on staging links to a page that exists there; else
 * NEXT_PUBLIC_SITE_URL; else the live site. Never taken from the request's Host
 * header (a user could point card links at another site); http://localhost:3000
 * only in local development.
 */
export function siteUrl(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/^https?:\/\//, "");
  for (const v of [process.env.PNL_SHARE_BASE_URL, vercel ? `https://${vercel}` : undefined, process.env.NEXT_PUBLIC_SITE_URL]) {
    const s = v?.trim().replace(/\/+$/, "");
    if (s && /^https?:\/\/[^\s/]+$/.test(s)) return s;
  }
  return process.env.NODE_ENV === "production" ? "https://raptorx.trade" : "http://localhost:3000";
}
