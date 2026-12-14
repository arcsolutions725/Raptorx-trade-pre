/**
 * Typed client for the trading API (contract: src/lib/contracts/trading.ts).
 *
 * Every call sends the Privy access token as "Authorization: Bearer". The
 * server identifies the user from that token only, so no call ever sends a
 * user id. Errors come back as TradingApiError with the contract error code.
 *
 * Never put a seed phrase or private key into any of these calls: export and
 * import happen inside Privy (see src/hooks/trading/useWalletSecurity.ts).
 */
import { getAccessToken } from "@privy-io/react-auth";
import {
  TRADING_API,
  type ApiErrorBody,
  type ApiErrorCode,
  type CreatePnlCardRequest,
  type DeletePnlCardResponse,
  type PnlCard,
  type PnlQuery,
  type PnlSummary,
  type PositionDetail,
  type SetActiveWalletRequest,
  type SwapConfirmRequest,
  type SwapConfirmResponse,
  type SwapPrice,
  type SwapQuote,
  type SwapQuoteRequest,
  type SwapRequest,
  type TradesPage,
  type TradesQuery,
  type WalletBalances,
  type WalletBalancesQuery,
  type WalletEventRequest,
  type WalletEventResponse,
  type WalletOverview,
} from "@/lib/contracts/trading";
import {
  PORTFOLIO_API,
  type PortfolioHistory,
  type PortfolioHistoryQuery,
  type PortfolioPerformance,
  type PortfolioPerformanceQuery,
  type PortfolioQuery,
  type PortfolioSummary,
} from "@/lib/contracts/portfolio";

import {
  WITHDRAW_API,
  type WithdrawConfirmRequest,
  type WithdrawConfirmResponse,
  type WithdrawOptions,
  type WithdrawOptionsQuery,
  type WithdrawQuote,
  type WithdrawRequest,
  type WithdrawalsPage,
  type WithdrawalsQuery,
} from "@/lib/contracts/withdraw";
import {
  REFERRALS_API,
  type ReferralsSummary,
  type UpdateReferralCodeResponse,
} from "@/lib/contracts/referrals";
import {
  ANY_DEPOSIT_API,
  type AnyDepositState,
  type ConvertQuote,
  type ConvertQuoteRequest,
  type ConvertStatus,
  type ConvertStatusRequest,
} from "@/lib/contracts/anyDeposit";

export class TradingApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly fields?: Record<string, string>;

  constructor(status: number, body: Partial<ApiErrorBody>) {
    super(body.error || "Something went wrong. Please try again.");
    this.name = "TradingApiError";
    this.status = status;
    this.code = body.code ?? "INTERNAL";
    this.fields = body.fields;
  }
}

let sampleData = false;
/**
 * True when the last answer was sample data (header x-mock), as on a staging
 * site without the trading backend. Nothing may be signed then.
 */
export const isSampleData = () => sampleData;

type Query = Record<string, string | number | boolean | undefined>;

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, opts: { body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.auth !== false) {
    const token = await getAccessToken();
    if (!token) throw new TradingApiError(401, { error: "Sign in to continue.", code: "UNAUTHORIZED" });
    headers.authorization = `Bearer ${token}`;
  }
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new TradingApiError(0, { error: "Network error. Check your connection.", code: "UPSTREAM_UNAVAILABLE" });
  }
  sampleData = res.headers.has("x-mock");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new TradingApiError(res.status, data as Partial<ApiErrorBody>);
  return data as T;
}

export const tradingApi = {
  wallet: () => call<WalletOverview>("GET", TRADING_API.wallet),
  syncWallet: () => call<WalletOverview>("POST", TRADING_API.walletSync),
  setActiveWallet: (body: SetActiveWalletRequest) => call<WalletOverview>("POST", TRADING_API.walletActive, { body }),
  balances: (q: WalletBalancesQuery = {}) => call<WalletBalances>("GET", withQuery(TRADING_API.walletBalances, q as Query)),
  recordWalletEvent: (body: WalletEventRequest) => call<WalletEventResponse>("POST", TRADING_API.walletEvents, { body }),

  withdrawOptions: (q: WithdrawOptionsQuery) => call<WithdrawOptions>("GET", withQuery(WITHDRAW_API.withdraw, q as Query)),
  prepareWithdrawal: (req: WithdrawRequest) => call<WithdrawQuote>("POST", WITHDRAW_API.withdraw, { body: req }),
  confirmWithdrawal: (req: WithdrawConfirmRequest) => call<WithdrawConfirmResponse>("POST", WITHDRAW_API.confirm, { body: req }),
  withdrawals: (q: WithdrawalsQuery = {}) => call<WithdrawalsPage>("GET", withQuery(WITHDRAW_API.withdrawals, q as Query)),

  price: (req: SwapRequest) => call<SwapPrice>("GET", withQuery(TRADING_API.swapPrice, req as Query)),
  quote: (req: SwapQuoteRequest) => call<SwapQuote>("POST", TRADING_API.swapQuote, { body: req }),
  confirm: (req: SwapConfirmRequest) => call<SwapConfirmResponse>("POST", TRADING_API.swapConfirm, { body: req }),
  trades: (q: TradesQuery = {}) => call<TradesPage>("GET", withQuery(TRADING_API.swapTrades, q as Query)),

  pnl: (q: PnlQuery = {}) => call<PnlSummary>("GET", withQuery(TRADING_API.pnl, q as Query)),
  position: (token: string) => call<PositionDetail>("GET", TRADING_API.pnlPosition(token)),
  portfolio: (q: PortfolioQuery = {}) => call<PortfolioSummary>("GET", withQuery(PORTFOLIO_API.summary, q as Query)),
  portfolioHistory: (q: PortfolioHistoryQuery = {}) => call<PortfolioHistory>("GET", withQuery(PORTFOLIO_API.history, q as Query)),
  portfolioPerformance: (q: PortfolioPerformanceQuery = {}) =>
    call<PortfolioPerformance>("GET", withQuery(PORTFOLIO_API.performance, q as Query)),
  createCard: (req: CreatePnlCardRequest) => call<PnlCard>("POST", TRADING_API.pnlCards, { body: req }),
  /** Public: works signed out (the shared card page). */
  card: (id: string) => call<PnlCard>("GET", TRADING_API.pnlCard(id), { auth: false }),
  deleteCard: (id: string) => call<DeletePnlCardResponse>("DELETE", TRADING_API.pnlCard(id)),

  anyDeposits: () => call<AnyDepositState>("GET", ANY_DEPOSIT_API.state),
  anyDepositQuote: (body: ConvertQuoteRequest) => call<ConvertQuote>("POST", ANY_DEPOSIT_API.quote, { body }),
  anyDepositStatus: (body: ConvertStatusRequest) => call<ConvertStatus>("POST", ANY_DEPOSIT_API.status, { body }),

  referrals: () => call<ReferralsSummary>("GET", REFERRALS_API.summary),
  setReferralCode: (code: string) => call<UpdateReferralCodeResponse>("POST", REFERRALS_API.code, { body: { code } }),
};

/** "Share on X" link for a card: opens X's composer with the text and card link. */
export function xShareUrl(card: PnlCard): string {
  const pct = `${card.pnlPct >= 0 ? "+" : ""}${card.pnlPct.toFixed(2)}%`;
  const what = card.token ? `$${card.token.symbol}` : "my portfolio";
  const when = card.period === "ALL" ? "all time" : card.period;
  const text = `${card.result === "profit" ? "Up" : "Down"} ${pct} on ${what} (${when}) with RaptorX`;
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(card.shareUrl)}`;
}
