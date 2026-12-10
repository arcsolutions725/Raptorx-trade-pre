/**
 * Predict.fun on-chain calls (approvals, redeem) and the errors a trade can end in, in plain words.
 *
 * `tx.wait()` had no limit, so a slow or dropped BNB Chain transaction left the button spinning forever. Every wait
 * now has a bound: past it the user is told the transaction is still confirming, and the next click checks that
 * transaction's receipt instead of sending a second one.
 */
import { withTimeout } from "@/lib/wallet/evmChain";

/** How long a click waits for one BNB Chain transaction (blocks are a few seconds; 90 s covers a busy network). */
export const PREDICT_FUN_TX_TIMEOUT_MS = 90_000;
/** A transaction we stopped waiting for is checked again on the next click for this long, then forgotten. */
export const PREDICT_FUN_PENDING_TX_TTL_MS = 15 * 60_000;

export class PredictFunTxPendingError extends Error {
  readonly txHash: string;
  constructor(what: string, txHash: string) {
    super(`Your ${what} is still confirming on BNB Chain. Check again in a minute, then try again.`);
    this.name = "PredictFunTxPendingError";
    this.txHash = txHash;
  }
}

type PendingTx = { hash: string; at: number };
const pendingTxs = new Map<string, PendingTx>();

export function rememberPendingPredictFunTx(key: string, hash: string, now = Date.now()): void {
  pendingTxs.set(key, { hash, at: now });
}

export function forgetPendingPredictFunTx(key: string): void {
  pendingTxs.delete(key);
}

/** The transaction still awaited for `key` (an approval or a redeem), unless it is older than the TTL. */
export function readPendingPredictFunTx(key: string, now = Date.now()): string | null {
  const p = pendingTxs.get(key);
  if (!p) return null;
  if (now - p.at > PREDICT_FUN_PENDING_TX_TTL_MS) {
    pendingTxs.delete(key);
    return null;
  }
  return p.hash;
}

type ReceiptLike = { status?: number | null; transactionHash?: string } | null | undefined;

/**
 * Before sending a transaction for `key`: if an earlier one is still unconfirmed, stop here (no duplicate approval
 * or redeem). A confirmed or failed one is forgotten, and the caller re-reads the chain and carries on.
 */
export async function assertNoPendingPredictFunTx(
  key: string,
  what: string,
  getReceipt: (hash: string) => Promise<ReceiptLike>
): Promise<void> {
  const hash = readPendingPredictFunTx(key);
  if (!hash) return;
  const receipt = await getReceipt(hash).catch(() => null);
  if (!receipt) throw new PredictFunTxPendingError(what, hash);
  forgetPendingPredictFunTx(key);
}

type TxLike = { hash: string; wait: (confirmations?: number) => Promise<ReceiptLike> };

const STILL_PENDING = "__predictfun_tx_still_pending__";

/**
 * Waits for one confirmation, at most `timeoutMs`. Returns the transaction hash; throws a
 * `PredictFunTxPendingError` when it is still unconfirmed, or a plain error when it failed.
 */
export async function waitForPredictFunTx(
  tx: TxLike,
  opts: { what: string; timeoutMs?: number; pendingKey?: string }
): Promise<string> {
  const { what, pendingKey } = opts;
  if (pendingKey) rememberPendingPredictFunTx(pendingKey, tx.hash);
  const waiting = tx.wait(1);
  // once it does confirm (even after we stopped waiting), the next click needn't check it again
  if (pendingKey) {
    waiting.then(
      () => forgetPendingPredictFunTx(pendingKey),
      () => forgetPendingPredictFunTx(pendingKey)
    );
  }
  let receipt: ReceiptLike;
  try {
    receipt = await withTimeout(waiting, opts.timeoutMs ?? PREDICT_FUN_TX_TIMEOUT_MS, STILL_PENDING);
  } catch (e) {
    if (e instanceof Error && e.message === STILL_PENDING) throw new PredictFunTxPendingError(what, tx.hash);
    throw new Error(`Your ${what} failed on BNB Chain. Try again.`);
  }
  if (!receipt || receipt.status !== 1) throw new Error(`Your ${what} failed on BNB Chain. Try again.`);
  return receipt.transactionHash ?? tx.hash;
}

/** Predict.fun REST error codes (dev.predict.fun/resources/errors) as short instructions. */
const API_ERROR_TEXT: Record<string, string> = {
  unauthorized: "Your Predict.fun sign-in expired. Try again and approve the sign-in in your wallet.",
  too_many_requests: "Too many requests right now. Wait a moment, then try again.",
  create_order_insufficient_collateral_balance:
    "Not enough USDT for this order (open buy orders count too). Lower the amount or deposit USDT.",
  create_order_insufficient_collateral_allowance:
    "Your USDT approval hasn't reached Predict.fun yet. Wait a few seconds, then try again.",
  create_order_insufficient_shares_balance:
    "You don't have that many shares free to sell. Lower the size or cancel your open sell orders.",
  create_order_exchange_not_approved:
    "Your share approval hasn't reached Predict.fun yet. Wait a few seconds, then try again.",
  create_order_neg_risk_adapter_not_approved:
    "Your share approval hasn't reached Predict.fun yet. Wait a few seconds, then try again.",
  create_order_min_order_value_not_met: "The minimum buy is 1 USDT. Enter a larger amount.",
  create_order_min_order_size_not_met:
    "That sell is too small. Limit sells need at least 1 share, market sells 0.01.",
  create_order_market_not_trading: "This market isn't taking orders right now.",
  create_order_trading_disabled: "This market isn't matching orders right now. Try again later.",
  create_order_market_orders_disabled: "Market orders are paused on this market. Use a limit order.",
  create_order_market_token_not_found: "This market isn't taking orders right now.",
  create_order_exchange_paused: "Predict.fun has paused trading. Try again later.",
  create_order_contract_paused: "Predict.fun has paused trading. Try again later.",
  create_order_price_out_of_range: "Enter a price between 0 and 1 USDT (1¢ to 99¢).",
  create_order_price_precision_too_high: "That price has too many decimals for this market.",
  create_order_market_amounts_mismatch: "The price moved. Try again.",
  create_order_fee_rate_too_low: "This market's fee changed. Reload the page and try again.",
  create_order_max_orders_per_market_exceeded:
    "You have too many open orders on this market. Cancel some, then try again.",
  create_order_duplicate_order: "This order was already sent. Check your open orders.",
  create_order_unsupported_wallet: "Predict.fun doesn't support this wallet type for trading.",
};

/** `{ error: "<code>", message }` from a Predict.fun error body (the `detail` our routes pass through). */
export function readPredictFunApiErrorBody(text: string): { code: string; message: string } | null {
  try {
    const j = JSON.parse(String(text ?? "")) as { error?: unknown; message?: unknown };
    const code = typeof j?.error === "string" ? j.error.trim() : "";
    const message = typeof j?.message === "string" ? j.message.trim() : "";
    if (!code && !message) return null;
    return { code, message };
  } catch {
    return null;
  }
}

/** A Predict.fun API error code or message as something the user can act on. */
export function predictFunApiErrorText(code: string, message = "", status?: number): string {
  if (code && API_ERROR_TEXT[code]) return API_ERROR_TEXT[code];
  if (status === 401) return API_ERROR_TEXT.unauthorized;
  if (status === 429) return API_ERROR_TEXT.too_many_requests;
  if (/jurisdiction/i.test(message) || (status === 403 && code === "forbidden")) {
    return "Predict.fun trading isn't available in your region.";
  }
  if (message) return message.length > 200 ? `${message.slice(0, 200)}…` : message;
  if (code) return `Predict.fun refused the request (${code}).`;
  return "Predict.fun refused the request. Try again.";
}

/** Any error from a Buy / Sell / Cancel / Redeem click, as one short sentence that says what to do next. */
export function friendlyPredictFunError(e: unknown): string {
  if (e instanceof PredictFunTxPendingError) return e.message;
  const err = e as { code?: unknown; message?: unknown; reason?: unknown; error?: { message?: unknown } } | null;
  const code = err?.code;
  const msg = String(err?.reason ?? err?.error?.message ?? err?.message ?? e ?? "").trim();
  if (code === 4001 || code === "ACTION_REJECTED" || /user (rejected|denied|cancel)|rejected the request|request rejected/i.test(msg)) {
    return "You cancelled the request in your wallet.";
  }
  if (code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(msg)) {
    return "You need a little BNB on BNB Chain to pay the network fee. Add BNB, then try again.";
  }
  if (!msg) return "Something went wrong. Try again.";
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}
