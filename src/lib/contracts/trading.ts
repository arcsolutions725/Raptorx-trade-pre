/**
 * RaptorX trading API contract: the user's Base wallet, 0x swaps (Buy/Sell),
 * PnL, and shareable PnL cards.
 *
 * This file is the single source of truth for these endpoints. Backend routes
 * validate requests with the schemas below and answer with the response types.
 * The frontend repo gets a copy with "// FRONTEND STUB" on its first line,
 * written by scripts/sync-contracts.mjs in the backend repo: change it here,
 * never in the copy. It ships to the browser, so it must not import
 * server-only code.
 *
 * Conventions for every endpoint in this file
 * - Auth: send the header  Authorization: Bearer <Privy access token>
 *   (from Privy's getAccessToken()). The user always comes from the token; no
 *   endpoint accepts a user id. Only the public PnL card reads (the card JSON
 *   and its image) work without it.
 * - Chain: Base mainnet only (chainId 8453).
 * - Amounts: on-chain amounts are integers in the token's base units, sent as
 *   strings ("raw"). TokenAmount also carries the decimals and the exact
 *   decimal string. USD values are plain numbers for display, or null when no
 *   price is known.
 * - Addresses: requests accept any letter case; responses are checksummed.
 * - Times: ISO 8601 strings in UTC.
 * - Errors: every non-2xx response body is ApiErrorBody.
 */
import { z } from "zod";

/* -------------------------------------------------------------------------- */
/* Chain, tokens and limits                                                   */
/* -------------------------------------------------------------------------- */

export const BASE_CHAIN_ID = 8453 as const;
export const BASE_EXPLORER_URL = "https://basescan.org";

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

/** How 0x and this API name native ETH (it has no contract address). */
export const NATIVE_ETH_ADDRESS: Address = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const USDC_BASE_ADDRESS: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** Wrapped ETH on Base: a pay token like ETH and USDC, never the traded `token` (it is ETH). */
export const WETH_BASE_ADDRESS: Address = "0x4200000000000000000000000000000000000006";
/**
 * 0x AllowanceHolder on Base: the only contract a swap transaction may call
 * and the only spender an approval may name. The browser checks this too
 * before asking the user to sign.
 */
export const ALLOWANCE_HOLDER_ADDRESS: Address = "0x0000000000001fF3684f28c67538d4D072C22734";

export interface TokenInfo {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  /** Image URL, or null when unknown (show a placeholder). */
  logoUrl: string | null;
}

/**
 * Tokens a user can pay with (Buy) or receive (Sell), in menu order. WETH was added on 2026-12-02 (client:
 * deposits are ETH, WETH and USDC, so all three can be traded with).
 */
export const PAY_TOKENS = {
  ETH: {
    address: NATIVE_ETH_ADDRESS,
    symbol: "ETH",
    name: "Ether",
    decimals: 18,
    logoUrl: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png",
  },
  USDC: {
    address: USDC_BASE_ADDRESS,
    symbol: "USDC",
    name: "USD Coin",
    decimals: 6,
    logoUrl: "https://coin-images.coingecko.com/coins/images/6319/large/USDC.png",
  },
  WETH: {
    address: WETH_BASE_ADDRESS,
    symbol: "WETH",
    name: "Wrapped Ether",
    decimals: 18,
    logoUrl: "https://coin-images.coingecko.com/coins/images/2518/large/weth.png",
  },
} as const satisfies Record<string, TokenInfo>;

export type PayTokenSymbol = keyof typeof PAY_TOKENS;

export function findPayToken(address: string): TokenInfo | undefined {
  const a = address.toLowerCase();
  return Object.values(PAY_TOKENS).find((t) => t.address.toLowerCase() === a);
}

/** Slippage limits, in basis points (100 bps = 1%). The server enforces min/max. */
export const SLIPPAGE = {
  minBps: 10,
  maxBps: 5000,
  /** Used when the request leaves slippageBps out (the UI's "Auto"). */
  defaultBps: 100,
  /** Show a warning above this. */
  warnAboveBps: 500,
  presetsBps: [50, 100, 300],
} as const;

/** Refresh an indicative price this often while the Buy/Sell panel is open. */
export const PRICE_REFRESH_SECONDS = 15;

/** An amount of a token, exact. */
export interface TokenAmount {
  /** Integer in base units, e.g. "1500000" for 1.5 USDC. */
  raw: string;
  decimals: number;
  /** The same amount as an exact decimal string, e.g. "1.5". */
  amount: string;
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export const API_ERROR_CODES = [
  /** 401: missing, invalid or expired Privy token. Sign in again. */
  "UNAUTHORIZED",
  /** 403: the request is not allowed for this user (e.g. not their wallet). */
  "FORBIDDEN",
  /** 404 */
  "NOT_FOUND",
  /** 400: see `fields` for which input is wrong. */
  "VALIDATION_FAILED",
  /** 429: too many requests; retry after a short wait. */
  "RATE_LIMITED",
  /** 409: the user has no Base wallet yet; call the wallet sync endpoint. */
  "NO_ACTIVE_WALLET",
  /** 422: no route for this token or size. */
  "INSUFFICIENT_LIQUIDITY",
  /** 422: amount below the minimum the router accepts. */
  "AMOUNT_TOO_SMALL",
  /** 410: the quote is older than its expiry; request a new one. */
  "QUOTE_EXPIRED",
  /** 403: trading this token is blocked (e.g. flagged as a scam). */
  "TOKEN_BLOCKED",
  /** 422: the transaction does not match the quote or the user's wallet. */
  "TX_MISMATCH",
  /** 409: the same thing is already running or was just tried (e.g. converting a deposited coin). */
  "IN_PROGRESS",
  /** 502/503: 0x, Privy or the Base RPC is unavailable; retry later. */
  "UPSTREAM_UNAVAILABLE",
  /** 500 */
  "INTERNAL",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  /** Human-readable message, safe to show to the user. */
  error: string;
  code: ApiErrorCode;
  /** For VALIDATION_FAILED: input field -> problem. */
  fields?: Record<string, string>;
}

/* -------------------------------------------------------------------------- */
/* Shared request field schemas                                               */
/* -------------------------------------------------------------------------- */

export const addressSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Must be a 0x address")
  .transform((a) => a.toLowerCase() as Address);

export const txHashSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{64}$/, "Must be a transaction hash")
  .transform((h) => h.toLowerCase() as Hex);

/** Positive integer in base units, as a string. */
export const rawAmountSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,77}$/, "Must be a positive whole number of base units");

/* -------------------------------------------------------------------------- */
/* Wallet                                                                     */
/* -------------------------------------------------------------------------- */

/** "generated": created by Privy for the user. "imported": the user's own seed phrase or key. */
export type WalletKind = "generated" | "imported";

export interface WalletInfo {
  address: Address;
  kind: WalletKind;
  /** The wallet that trades. Exactly one wallet is active once the user has any. */
  isActive: boolean;
  createdAt: string;
}

/**
 * GET wallet overview, POST wallet sync, POST set active wallet -> WalletOverview
 * (paths: TRADING_API.wallet, .walletSync, .walletActive)
 *
 * Wallet sync reads the user's wallets from Privy on the server (never from the
 * browser) and stores them. Call it after login and after an import.
 */
export interface WalletOverview {
  chainId: typeof BASE_CHAIN_ID;
  /** null until the user has a wallet (e.g. right after sign-up: call sync). */
  activeAddress: Address | null;
  wallets: WalletInfo[];
}

/** POST set active wallet. The address must be one of the user's wallets (else 403). */
export const setActiveWalletRequestSchema = z.strictObject({
  address: addressSchema,
});
export type SetActiveWalletRequest = z.input<typeof setActiveWalletRequestSchema>;

export interface TokenBalance {
  token: TokenInfo;
  amount: TokenAmount;
  priceUsd: number | null;
  valueUsd: number | null;
}

/**
 * GET wallet balances (path: TRADING_API.walletBalances), for the active wallet.
 * `token`: also return this token's balance, even if the user never traded it.
 */
export const walletBalancesQuerySchema = z.strictObject({ token: addressSchema.optional() });
export type WalletBalancesQuery = z.input<typeof walletBalancesQuerySchema>;

export interface WalletBalances {
  chainId: typeof BASE_CHAIN_ID;
  address: Address;
  /** ETH, used for gas and for buying. */
  native: TokenBalance;
  /**
   * USDC first, then WETH (both always present, zero included), then the requested `token` (zero balance included),
   * then tokens the user holds from RaptorX trades, by value. Find a token by address, not by position.
   */
  tokens: TokenBalance[];
  totalValueUsd: number | null;
  updatedAt: string;
}

/**
 * POST wallet event (path: TRADING_API.walletEvents): records that the user
 * opened Privy's export window or finished an import, so we can alert them by
 * email. It carries an address only. Never send a seed phrase or key: unknown
 * fields are rejected.
 */
export const WALLET_EVENT_TYPES = ["export_opened", "import_completed"] as const;
export type WalletEventType = (typeof WALLET_EVENT_TYPES)[number];

export const walletEventRequestSchema = z.strictObject({
  type: z.enum(WALLET_EVENT_TYPES),
  address: addressSchema,
});
export type WalletEventRequest = z.input<typeof walletEventRequestSchema>;

export interface WalletEventResponse {
  recorded: true;
}

/* -------------------------------------------------------------------------- */
/* Swaps (0x, Base)                                                           */
/* -------------------------------------------------------------------------- */

export type TradeSide = "buy" | "sell";

/**
 * GET price (query string) and POST quote (JSON body) take the same fields
 * (paths: TRADING_API.swapPrice, .swapQuote).
 *
 * - side "buy":  spend `amount` of payToken to buy `token`.
 * - side "sell": sell `amount` of `token` for payToken.
 * `amount` is always what the wallet spends, in that token's base units.
 */
const swapFields = z.strictObject({
  side: z.enum(["buy", "sell"]),
  /** The token being bought or sold. */
  token: addressSchema,
  /** ETH, USDC or WETH (see PAY_TOKENS). */
  payToken: addressSchema,
  amount: rawAmountSchema,
  /** Leave out for the default (SLIPPAGE.defaultBps). */
  slippageBps: z.coerce.number().int().min(SLIPPAGE.minBps).max(SLIPPAGE.maxBps).optional(),
});

const isPayToken = (r: { payToken: string }) => findPayToken(r.payToken) !== undefined;
/** `token` is what is bought or sold: never ETH, WETH or USDC themselves. */
const isTradableToken = (r: { token: string }) => findPayToken(r.token) === undefined;
const TOKEN_MESSAGE = "Choose a token other than ETH, WETH or USDC";
export const PAY_TOKEN_MESSAGE = "Pay with ETH, USDC or WETH";

export const swapRequestSchema = swapFields
  .refine(isPayToken, { message: PAY_TOKEN_MESSAGE, path: ["payToken"] })
  .refine(isTradableToken, { message: TOKEN_MESSAGE, path: ["token"] });
export type SwapRequest = z.input<typeof swapRequestSchema>;

/**
 * POST quote takes the same fields plus approvalTxHash: after sending the
 * approval transaction, request a new quote with its hash and the server waits
 * for that approval to be mined before checking the allowance.
 */
export const swapQuoteRequestSchema = swapFields
  .extend({ approvalTxHash: txHashSchema.optional() })
  .refine(isPayToken, { message: PAY_TOKEN_MESSAGE, path: ["payToken"] })
  .refine(isTradableToken, { message: TOKEN_MESSAGE, path: ["token"] });
export type SwapQuoteRequest = z.input<typeof swapQuoteRequestSchema>;

export interface SwapFee {
  bps: number;
  amount: TokenAmount;
  token: TokenInfo;
  valueUsd: number | null;
}

export interface SwapApproval {
  /** True when the wallet must approve sellToken before the swap (never for ETH). */
  required: boolean;
  spender: Address | null;
  token: Address | null;
  /** Exact amount to approve, in base units. Never unlimited. */
  amount: string | null;
}

export type RiskLevel = "none" | "warning" | "danger";

export interface RiskInfo {
  level: RiskLevel;
  /** Short reasons to show, e.g. "Liquidity under $100k". Empty when level is "none". */
  reasons: string[];
}

/** Where the swap goes, for the "Route" line. */
export interface SwapRoute {
  /** Symbols from sellToken to buyToken along the largest part of the swap: ["ETH", "WETH", "VVV"]. */
  path: string[];
  /** Exchanges used, largest part first, named as 0x names them: ["Uniswap_V4", "Aerodrome_V3"]. */
  sources: string[];
}

/** GET price -> SwapPrice. Indicative only: nothing to sign. */
export interface SwapPrice {
  chainId: typeof BASE_CHAIN_ID;
  side: TradeSide;
  /** What the wallet spends: payToken on a buy, token on a sell. */
  sellToken: TokenInfo;
  /** What the wallet receives. */
  buyToken: TokenInfo;
  sellAmount: TokenAmount;
  /** Expected amount received, after fees. */
  buyAmount: TokenAmount;
  /** Guaranteed minimum received; the swap reverts below this. */
  minBuyAmount: TokenAmount;
  slippageBps: number;
  /** buyToken received per 1 sellToken, as a decimal string (6 significant digits). */
  rate: string;
  /** USD price of `token` (the one bought or sold). */
  tokenPriceUsd: number | null;
  /** Price impact in bps, when known. */
  priceImpactBps: number | null;
  /** null when the router doesn't say. Display only. */
  route: SwapRoute | null;
  /**
   * Fees are always in the pay token (ETH, USDC or WETH), never in the traded token, and are already
   * included in the amounts above. Show one "Fee" line with platform + router.
   */
  fees: {
    /** RaptorX's fee. null when no RaptorX fee is charged. */
    platform: SwapFee | null;
    /** The swap router's own fee (0x charges one on some pairs). */
    router: SwapFee | null;
    /** Estimated network (gas) fee. */
    networkWei: string | null;
    networkUsd: number | null;
  };
  approval: SwapApproval;
  balance: {
    /** False when the wallet holds less than sellAmount (or too little ETH for gas). */
    sufficient: boolean;
    available: TokenAmount;
  };
  risk: RiskInfo;
}

export interface EvmTransaction {
  chainId: typeof BASE_CHAIN_ID;
  to: Address;
  data: Hex;
  /** Wei, as a decimal string. */
  value: string;
  gas: string | null;
}

/** POST quote -> SwapQuote: a firm quote for the user's active wallet. */
export interface SwapQuote extends SwapPrice {
  /** Send back in the confirm call. */
  quoteId: string;
  /** Request a new quote after this many seconds. */
  expiresInSeconds: number;
  /** The wallet that must send the transaction (the user's active wallet). */
  taker: Address;
  /** When approval.required: send this first, then request a new quote with approvalTxHash. */
  approvalTransaction: EvmTransaction | null;
  /** The swap to send with the active wallet. null while approval is required. */
  transaction: EvmTransaction | null;
}

/**
 * POST confirm (path: TRADING_API.swapConfirm), after the wallet sends the swap.
 * The server reads the transaction on Base, records the real amounts and awards
 * points. Safe to repeat: while status is "pending", call again every 2 seconds.
 */
export const swapConfirmRequestSchema = z.strictObject({
  quoteId: z.string().min(1).max(64),
  txHash: txHashSchema,
});
export type SwapConfirmRequest = z.input<typeof swapConfirmRequestSchema>;

export type TradeStatus = "pending" | "confirmed" | "failed";

export interface Trade {
  id: string;
  status: TradeStatus;
  side: TradeSide;
  token: TokenInfo;
  /** Tokens bought or sold (as recorded on-chain once confirmed). */
  tokenAmount: TokenAmount;
  payToken: TokenInfo;
  /** ETH/USDC spent (buy) or received (sell). */
  payAmount: TokenAmount;
  /** USD price per token at the time of the trade. */
  priceUsd: number | null;
  /** USD value of the trade: spent on a buy (fees included), received on a sell (after fees). */
  valueUsd: number | null;
  /** Platform + router fees, in USD. */
  feeUsd: number | null;
  slippageBps: number;
  pointsAwarded: number;
  txHash: Hex;
  explorerUrl: string;
  createdAt: string;
  confirmedAt: string | null;
}

export interface SwapConfirmResponse {
  status: TradeStatus;
  /** null only while the transaction is not yet visible on-chain. */
  trade: Trade | null;
  /** When failed: a short reason, e.g. "Price moved more than your slippage". */
  failureReason: string | null;
  explorerUrl: string;
}

/** GET trade history (path: TRADING_API.swapTrades), newest first. */
export const tradesQuerySchema = z.strictObject({
  token: addressSchema.optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type TradesQuery = z.input<typeof tradesQuerySchema>;

export interface TradesPage {
  trades: Trade[];
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/* PnL                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * PnL rules: only trades made on RaptorX count; average-cost method; the fee is
 * part of the cost. Percentages are percent values: 42.5 means +42.5%.
 */
export type PositionStatus = "open" | "closed";

export interface Position {
  token: TokenInfo;
  status: PositionStatus;
  /** Tokens still held from RaptorX trades (zero when closed). */
  holding: TokenAmount;
  /** Open: average cost of what is held. Closed: average buy price. */
  avgEntryPriceUsd: number | null;
  currentPriceUsd: number | null;
  /** Cost of what is still held. */
  costBasisUsd: number;
  currentValueUsd: number | null;
  /** Total USD spent on buys. */
  investedUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number | null;
  totalPnlUsd: number | null;
  /** totalPnlUsd as a percent of investedUsd. */
  totalPnlPct: number | null;
  buys: number;
  sells: number;
  firstTradeAt: string;
  lastTradeAt: string;
}

/** GET PnL summary (path: TRADING_API.pnl). */
export const pnlQuerySchema = z.strictObject({
  status: z.enum(["open", "closed", "all"]).default("all"),
});
export type PnlQuery = z.input<typeof pnlQuerySchema>;

export interface PnlTotals {
  investedUsd: number;
  currentValueUsd: number | null;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number | null;
  totalPnlUsd: number | null;
  totalPnlPct: number | null;
  /** Share of closed positions that made a profit, 0..1; null with none closed. */
  winRate: number | null;
  openPositions: number;
  closedPositions: number;
  trades: number;
}

export interface PnlSummary {
  /** Over all positions, whatever the status filter. */
  totals: PnlTotals;
  /** Filtered by `status`, open first, then by value. */
  positions: Position[];
  updatedAt: string;
}

/** GET one position with its trades (path: TRADING_API.pnlPosition(token)). */
export interface PositionDetail {
  /** The current round in this token: open while any of it is still held. */
  position: Position;
  /** Earlier closed rounds in this token, newest first. */
  pastPositions?: Position[];
  /** Newest first. */
  trades: Trade[];
}

/* -------------------------------------------------------------------------- */
/* PnL cards (shareable on X)                                                 */
/* -------------------------------------------------------------------------- */

/** The period a PnL covers. "ALL" is since the first RaptorX trade. */
export const PNL_PERIODS = ["24H", "7D", "30D", "ALL"] as const;
export type PnlPeriod = (typeof PNL_PERIODS)[number];

/** Card styles: "gold" (Gold), "claw" (Ember), "night" (Midnight). */
export const CARD_THEMES = ["gold", "claw", "night"] as const;
export type CardTheme = (typeof CARD_THEMES)[number];

export type CardScope = "token" | "portfolio";

/** Reward tier of the sharer, from their points. */
export const TIER_KEYS = ["hatchling", "fledgling", "talon", "raptor", "apex"] as const;
export type TierKey = (typeof TIER_KEYS)[number];

/**
 * POST create card (path: TRADING_API.pnlCards) -> PnlCard, status 201.
 * - scope "token" (default): the PnL of one token; `token` is required.
 * - scope "portfolio": the PnL of every RaptorX trade; `token` must be left out.
 */
export const createPnlCardRequestSchema = z
  .strictObject({
    scope: z.enum(["token", "portfolio"]).default("token"),
    token: addressSchema.optional(),
    /** "all" or one of the user's wallets. */
    wallet: z.union([z.literal("all"), addressSchema]).default("all"),
    period: z.enum(PNL_PERIODS).default("ALL"),
    theme: z.enum(CARD_THEMES).default("gold"),
    /** Show percentages only, no dollar amounts. */
    hideAmounts: z.boolean().default(false),
    /** Print the user's referral code on the card. */
    includeReferral: z.boolean().default(true),
  })
  .refine((r) => (r.scope === "token") === (r.token !== undefined), {
    message: "Send a token for a token card, and none for a portfolio card",
    path: ["token"],
  });
export type CreatePnlCardRequest = z.input<typeof createPnlCardRequestSchema>;

/**
 * A frozen snapshot of one position or of the whole portfolio, made when the
 * user shares it. Public: anyone with the link can read it (GET card, no auth),
 * so it holds no wallet address. The image (TRADING_API.pnlCardImage(id)) is a
 * 1200x630 PNG for X. DELETE card (owner only) -> { deleted: true }; the link
 * then returns 404.
 */
export interface PnlCard {
  /** Random and unguessable. */
  id: string;
  createdAt: string;
  /** Path of the public page, for links inside the app. */
  sharePath: string;
  /** Full URL of the public page, for X and copy-link. */
  shareUrl: string;
  /** Full URL of the card image (1320x1600 PNG; `?format=og` gives the 1200x630 link preview). */
  imageUrl: string;
  scope: CardScope;
  period: PnlPeriod;
  theme: CardTheme;
  username: string;
  tier: TierKey;
  /** null when the user left it off the card. */
  referralCode: string | null;
  /** null on a portfolio card. */
  token: TokenInfo | null;
  /** "All wallets", "RaptorX Base wallet"...: never an address. */
  walletLabel: string;
  /** null on a portfolio card. */
  positionStatus: PositionStatus | null;
  /** Drives the card's number color. */
  result: "profit" | "loss";
  pnlPct: number;
  hideAmounts: boolean;
  /** null when hideAmounts. */
  pnlUsd: number | null;
  /** Token card: USD spent on buys. Portfolio card: current value. null when hideAmounts. */
  investedUsd: number | null;
  valueUsd: number | null;
  /** Token card only. */
  entryPriceUsd: number | null;
  /** Token card only. Closed: average sell price. Open: the price when the card was made. */
  exitPriceUsd: number | null;
  /** Portfolio card only: how many tokens were held. */
  tokenCount: number | null;
  /** Token card: first buy to last sell (closed) or to card creation (open). null on a portfolio card. */
  holdingSeconds: number | null;
  /** Shape of the PnL over the period, each 0..1 (no dollar amounts). May be empty. */
  spark: number[];
}

export interface DeletePnlCardResponse {
  deleted: true;
}

/* -------------------------------------------------------------------------- */
/* Endpoint paths                                                             */
/* -------------------------------------------------------------------------- */

export const TRADING_API = {
  /** GET -> WalletOverview */
  wallet: "/api/wallet",
  /** GET -> WalletBalances */
  walletBalances: "/api/wallet/balances",
  /** POST (no body) -> WalletOverview */
  walletSync: "/api/wallet/sync",
  /** POST SetActiveWalletRequest -> WalletOverview */
  walletActive: "/api/wallet/active",
  /** POST WalletEventRequest -> WalletEventResponse */
  walletEvents: "/api/wallet/events",
  /** GET ?SwapRequest -> SwapPrice */
  swapPrice: "/api/swap/price",
  /** POST SwapQuoteRequest -> SwapQuote */
  swapQuote: "/api/swap/quote",
  /** POST SwapConfirmRequest -> SwapConfirmResponse */
  swapConfirm: "/api/swap/confirm",
  /** GET ?TradesQuery -> TradesPage */
  swapTrades: "/api/swap/trades",
  /** GET ?PnlQuery -> PnlSummary */
  pnl: "/api/pnl",
  /** GET -> PositionDetail */
  pnlPosition: (token: string) => `/api/pnl/positions/${encodeURIComponent(token)}`,
  /** POST CreatePnlCardRequest -> PnlCard (201) */
  pnlCards: "/api/pnl/cards",
  /** GET (public) -> PnlCard; DELETE -> DeletePnlCardResponse */
  pnlCard: (id: string) => `/api/pnl/cards/${encodeURIComponent(id)}`,
  /** GET (public) -> image/png 1200x630 */
  pnlCardImage: (id: string) => `/api/og/pnl/${encodeURIComponent(id)}`,
} as const;

export function explorerTxUrl(txHash: string): string {
  return `${BASE_EXPLORER_URL}/tx/${txHash}`;
}
