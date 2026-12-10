/**
 * Limitless trading through our server (browser <-> /api/limitless/*). Shared by the routes and the hooks.
 *
 * Limitless removed the cookie-session login (Dec 2025). Trading now runs through the Programmatic API as a
 * partner: our server holds a scoped HMAC token (LIMITLESS_API_TOKEN_ID / LIMITLESS_API_TOKEN_SECRET), each
 * user's wallet gets a Limitless sub-account in EOA mode (the user keeps their key and signs every order), and
 * orders go out with `onBehalfOf` = `ownerId` = that sub-account's profile id.
 * Docs: developers/programmatic-api, developers/authentication, developers/eip712-signing.
 */
import type { ApiErrorCode } from "@/lib/contracts/trading";

export const LIMITLESS_ROUTES = {
  /** GET: is trading switched on (credentials set) and Limitless's trading mode. Public. */
  status: "/api/limitless/trading",
  /** GET ?address=: does this wallet have its sub-account yet. POST: create it (wallet signature). */
  account: "/api/limitless/account",
  /** POST: a signed order. */
  orders: "/api/limitless/orders",
  /** POST { address, orderIds }. */
  cancelBatch: "/api/limitless/orders/cancel-batch",
  /** POST { address, items: [{ orderId }] }. */
  statusBatch: "/api/limitless/orders/status/batch",
  /** DELETE ?address=: cancel all of the wallet's orders in one market. */
  cancelAll: (slug: string) => `/api/limitless/orders/all/${encodeURIComponent(slug)}`,
  /** GET ?address=&statuses=: the wallet's orders in one market. */
  userOrders: (slug: string) => `/api/limitless/markets/${encodeURIComponent(slug)}/user-orders`,
} as const;

/** Limitless maintenance (developers/maintenance-mode). "normal" when no trading effect is active. */
export type LimitlessTradingMode = "normal" | "post_only" | "cancel_only" | "disabled";

export interface LimitlessTradingStatus {
  /** false until the owner sets the partner token on the server. */
  configured: boolean;
  mode: LimitlessTradingMode;
}

export type LimitlessAccountStatus =
  | { status: "ready" }
  /** First trade from this wallet: sign `signingMessage` (personal_sign) and POST it to create the sub-account. */
  | { status: "needs_signature"; signingMessage: string }
  /** The wallet already has its own Limitless profile (made on limitless.exchange or by our old sign-in): the
   *  API can't attach it to our partner account, so it can't trade through us. */
  | { status: "taken" };

/** Error codes of the /api/limitless trading routes, plus the shared API ones (UNAUTHORIZED, FORBIDDEN, ...). */
export type LimitlessErrorCode =
  | "NOT_CONFIGURED"
  | "NEEDS_ACCOUNT"
  | "ACCOUNT_TAKEN"
  | "FEE_RATE_MISMATCH"
  | "TRADING_PAUSED"
  | "REJECTED"
  | ApiErrorCode;

export interface LimitlessErrorBody {
  error: string;
  code: LimitlessErrorCode;
  /** FEE_RATE_MISMATCH: the rate to sign a new order with. */
  expectedFeeRateBps?: number;
}

/** Our answer to a placed order (a summary of Limitless's `execution`). */
export interface LimitlessPlacedOrder {
  orderId: string | null;
  matched: boolean;
  /** UNMATCHED, DELAYED (taker delay, see eligibleAt), MATCHED, MINED, CONFIRMED, RETRYING, FAILED, CANCELED. */
  settlementStatus: string | null;
  eligibleAt: string | null;
  /** Shares and USDC (before fee) that filled, when Limitless reports them. */
  filledShares: number | null;
  filledUsd: number | null;
}

export interface LimitlessOrderStatus {
  orderId: string;
  found: boolean;
  settlementStatus: string | null;
  matched: boolean;
  filledShares: number | null;
  filledUsd: number | null;
}

/** Statuses that mean the order traded. */
export const LIMITLESS_FILLED_STATUSES = new Set(["MATCHED", "MINED", "CONFIRMED"]);

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The strongest trading restriction in a GET /maintenance/status answer. */
export function tradingModeFromMaintenance(body: any): LimitlessTradingMode {
  const rank: Record<string, number> = { post_only: 1, cancel_only: 2, disabled: 3 };
  let best: LimitlessTradingMode = "normal";
  const active = Array.isArray(body?.active) ? body.active : [];
  for (const w of active) {
    for (const e of Array.isArray(w?.effects) ? w.effects : []) {
      if (e?.target !== "trading" || !(e?.mode in rank)) continue;
      if (best === "normal" || rank[e.mode] > rank[best]) best = e.mode as LimitlessTradingMode;
    }
  }
  return best;
}

/** Shares / USDC from an `execution.totalsRaw` (6-decimal strings), or nulls. */
export function executionTotals(execution: any): { filledShares: number | null; filledUsd: number | null } {
  const t = execution?.totalsRaw;
  const shares = Number(t?.contractsGross);
  const usd = Number(t?.usdGross);
  return {
    filledShares: Number.isFinite(shares) && shares > 0 ? shares / 1e6 : null,
    filledUsd: Number.isFinite(usd) && usd > 0 ? usd / 1e6 : null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
