/**
 * Plain-language messages for Polymarket trading failures: the @polymarket/client error classes (matched by
 * `name`, so this file needs no SDK import) and the CLOB's order rejection codes (OrderResponseErrorCode).
 */

type ErrorLike = { name?: string; message?: string; cause?: unknown; status?: number; restriction?: string };

function causeText(err: unknown, depth = 0): string {
  if (!err || typeof err !== "object" || depth > 3) return "";
  const e = err as ErrorLike;
  return `${e.message ?? ""} ${causeText(e.cause, depth + 1)}`;
}

/** What the CLOB said when it refused an order (`{ ok: false, code, message }`). */
export function orderRejectionMessage(code: string | undefined, message?: string): string {
  switch (code) {
    case "unmatched":
    case "fak_not_filled":
    case "fok_not_filled":
      return "Nothing on the order book matched at this price. Try again, or place a limit order.";
    case "insufficient_balance_or_allowance":
      return "Not enough balance for this order. Check your Polymarket cash (fees included), or your shares when selling.";
    case "market_not_ready":
      return "This market isn't open for trading yet.";
    case "post_only_would_cross":
      return "A post-only order can't match right away. Pick a price that rests on the book.";
    case "post_only_mode":
      return "Polymarket only accepts resting limit orders right now. Try again in a few minutes.";
    case "invalid_expiration":
      return "The order's expiry time is invalid. Try again.";
    case "invalid_nonce":
      return "The order signature expired. Try again.";
    default:
      return message?.trim() ? sentence(message) : "Polymarket didn't accept the order. Try again.";
  }
}

/** A thrown error from a Polymarket session, order, cancel, redeem or transfer. */
export function polymarketErrorMessage(err: unknown, fallback = "Something went wrong with Polymarket. Try again."): string {
  if (!err) return fallback;
  if (typeof err === "string") return sentence(err);
  const e = err as ErrorLike;
  const text = causeText(err);
  switch (e.name) {
    case "CancelledSigningError":
      return "You cancelled the signature in your wallet.";
    case "InsufficientLiquidityError":
      return "Not enough on the order book to fill this size. Try a smaller amount or a limit order.";
    case "RateLimitError":
      return "Polymarket is limiting requests right now. Try again in a minute.";
    case "TimeoutError":
      return "Polymarket is taking longer than usual. Check My orders in a minute before trying again.";
    case "TransactionFailedError":
      return "The transaction failed on Polygon. Nothing was moved. Try again.";
    case "TransportError":
      return "Couldn't reach Polymarket. Check your connection and try again.";
    case "SigningError": {
      const status = /status (\d{3})/.exec(text)?.[1];
      if (status === "401") return "Your login expired. Log in again to trade.";
      if (status === "503") return "Polymarket trading isn't switched on yet. Please try again later.";
      if (status === "429") return "Too many requests. Wait a minute and try again.";
      return "Your wallet couldn't sign this. Try again.";
    }
    case "RequestRejectedError":
      if (e.restriction === "restarting") return "Polymarket's matching engine is restarting. Try again in a minute.";
      if (e.restriction === "post_only") return orderRejectionMessage("post_only_mode");
      if (/not enough balance|allowance/i.test(text)) return orderRejectionMessage("insufficient_balance_or_allowance");
      if (/closed.only|close.only/i.test(text)) return "Your region can only close positions on Polymarket, not open new ones.";
      return e.message?.trim() ? sentence(e.message) : fallback;
    default:
      if (/user (rejected|denied)|rejected the request/i.test(text)) return "You cancelled the signature in your wallet.";
      return e.message?.trim() ? sentence(e.message) : fallback;
  }
}

/** First letter up, full stop at the end. */
function sentence(s: string): string {
  const t = s.trim();
  const up = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(up) ? up : `${up}.`;
}
