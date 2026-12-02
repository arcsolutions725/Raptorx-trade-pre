/**
 * RaptorX portfolio API contract: holdings, value and PnL over time, and the
 * numbers behind the share card. Same conventions as ./trading (auth, amounts,
 * times, errors). Base only.
 *
 * What counts
 * - Holdings and value: everything RaptorX can see in the user's wallets on Base.
 * - PnL: trades made on RaptorX only (average cost, fees included). Tokens that
 *   came from elsewhere are shown with a value but no cost or PnL.
 * - Outside wallets (MetaMask, ...) the user linked in Privy are read-only: they
 *   add to holdings and value, and can't trade here.
 */
import { z } from "zod";
import {
  BASE_CHAIN_ID,
  PNL_PERIODS,
  addressSchema,
  type Address,
  type PnlPeriod,
  type PositionStatus,
  type TokenAmount,
  type TokenInfo,
} from "./trading";

/** "all", or one of the addresses in PortfolioSummary.wallets (else 403). */
export const portfolioWalletSchema = z.union([z.literal("all"), addressSchema]).default("all");

/* -------------------------------------------------------------------------- */
/* Summary                                                                    */
/* -------------------------------------------------------------------------- */

/** GET portfolio (path: PORTFOLIO_API.summary) -> PortfolioSummary. */
export const portfolioQuerySchema = z.strictObject({ wallet: portfolioWalletSchema });
export type PortfolioQuery = z.input<typeof portfolioQuerySchema>;

export type PortfolioWalletKind = "generated" | "imported" | "external";

export interface PortfolioWallet {
  address: Address;
  kind: PortfolioWalletKind;
  /** "RaptorX Base wallet", "Imported wallet", "MetaMask"... */
  label: string;
  /** Privy's wallet name for an external wallet ("metamask", "coinbase_wallet"), for its logo. */
  client: string | null;
  /** The wallet that trades. */
  isActive: boolean;
  /** False for external wallets. */
  canTrade: boolean;
}

export interface PortfolioHolding {
  token: TokenInfo;
  amount: TokenAmount;
  /** Where it is held (only wallets in the current view with a balance). */
  wallets: { address: Address; amount: TokenAmount }[];
  priceUsd: number | null;
  /** 24h price change, percent. */
  change24hPct: number | null;
  valueUsd: number | null;
  /** Share of the total value, percent. null without a price. */
  allocationPct: number | null;
  /** Average cost of the part bought on RaptorX; null when none was. */
  avgCostUsd: number | null;
  /** Cost of the part bought on RaptorX and still held. */
  costBasisUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  /** True when it can be bought or sold here (false for ETH, WETH and USDC). */
  tradable: boolean;
}

export interface PortfolioTotals {
  valueUsd: number;
  /** Change of the value from 24h price moves. */
  dayChangeUsd: number;
  dayChangePct: number | null;
  /** Number of tokens held (ETH included). */
  tokenCount: number;
  /** USD spent on buys. */
  investedUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  /** totalPnlUsd as a percent of investedUsd; null with no buys. */
  totalPnlPct: number | null;
  /** Open position with the best unrealized percent, or null. */
  best: { token: TokenInfo; pnlPct: number } | null;
}

export interface PortfolioSummary {
  chainId: typeof BASE_CHAIN_ID;
  /** All of the user's wallets, trading wallets first. */
  wallets: PortfolioWallet[];
  /** The view these numbers are for. */
  wallet: "all" | Address;
  totals: PortfolioTotals;
  /** By value, highest first. Tokens without a price last. */
  holdings: PortfolioHolding[];
  /**
   * "all": every token in the wallets. "known": ETH, popular Base tokens and
   * tokens traded on RaptorX (a rarely used token may be missing).
   */
  coverage: "all" | "known";
  /** True when a wallet or price couldn't be read just now: totals may be low. */
  partial: boolean;
  updatedAt: string;
}

/* -------------------------------------------------------------------------- */
/* History (the Value / PNL chart)                                            */
/* -------------------------------------------------------------------------- */

export const PORTFOLIO_RANGES = ["24H", "7D", "30D", "90D", "ALL"] as const;
export type PortfolioRange = (typeof PORTFOLIO_RANGES)[number];

/** GET history (path: PORTFOLIO_API.history) -> PortfolioHistory. */
export const portfolioHistoryQuerySchema = z.strictObject({
  wallet: portfolioWalletSchema,
  range: z.enum(PORTFOLIO_RANGES).default("30D"),
});
export type PortfolioHistoryQuery = z.input<typeof portfolioHistoryQuerySchema>;

export interface PortfolioPoint {
  t: string;
  /** null before RaptorX started recording this wallet's value. */
  valueUsd: number | null;
  /** PnL of RaptorX trades up to this time; null where no price is known. */
  pnlUsd: number | null;
}

export interface PortfolioHistory {
  wallet: "all" | Address;
  range: PortfolioRange;
  /** When the value chart starts ("Tracking since ..."); null when nothing is recorded yet. */
  valueSince: string | null;
  /** Oldest first; the last point is now. */
  points: PortfolioPoint[];
}

/* -------------------------------------------------------------------------- */
/* Performance (the share-card preview)                                       */
/* -------------------------------------------------------------------------- */

/** GET performance (path: PORTFOLIO_API.performance) -> PortfolioPerformance. */
export const portfolioPerformanceQuerySchema = z.strictObject({
  wallet: portfolioWalletSchema,
  period: z.enum(PNL_PERIODS).default("30D"),
});
export type PortfolioPerformanceQuery = z.input<typeof portfolioPerformanceQuerySchema>;

/**
 * PnL over a period. pnlUsd is the change of total PnL in the period; pnlPct is
 * that as a percent of the position's value at the start plus what was bought
 * since (for "ALL": of everything spent on buys). null when a needed price is
 * unknown, or (pnlPct) when nothing was held or bought in the period.
 */
export interface Performance {
  pnlUsd: number | null;
  pnlPct: number | null;
  /** Shape of the PnL over the period, each 0..1. May be empty. */
  spark: number[];
}

export interface TokenPerformance extends Performance {
  token: TokenInfo;
  status: PositionStatus;
  entryPriceUsd: number | null;
  /** Open: current price. Closed: average sell price. */
  exitPriceUsd: number | null;
  valueUsd: number | null;
  investedUsd: number;
}

export interface PortfolioPerformance {
  wallet: "all" | Address;
  walletLabel: string;
  period: PnlPeriod;
  portfolio: Performance & { valueUsd: number; tokenCount: number };
  /** Every token traded on RaptorX: open positions first, then by value. */
  tokens: TokenPerformance[];
  updatedAt: string;
}

/* -------------------------------------------------------------------------- */
/* Endpoint paths                                                             */
/* -------------------------------------------------------------------------- */

export const PORTFOLIO_API = {
  /** GET ?PortfolioQuery -> PortfolioSummary */
  summary: "/api/portfolio",
  /** GET ?PortfolioHistoryQuery -> PortfolioHistory */
  history: "/api/portfolio/history",
  /** GET ?PortfolioPerformanceQuery -> PortfolioPerformance */
  performance: "/api/portfolio/performance",
} as const;
