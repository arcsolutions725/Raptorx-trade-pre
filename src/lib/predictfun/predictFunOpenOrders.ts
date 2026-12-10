/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Open orders (GET /v1/orders?status=OPEN) and removing them (POST /v1/orders/remove).
 *
 * Removing through the API is free and immediate: the order leaves Predict's book (its signature stays valid
 * on-chain, which is fine for a user who just changed their mind). The response sorts the ids into `removed`, `noop`
 * (already filled, removed or cancelled) and `rejected` (an up/down market's short removal lock; try again shortly).
 * If one id doesn't belong to the signed-in wallet the whole request is a 401 and nothing is removed.
 * @see https://dev.predict.fun/trading/cancel-orders
 */
import { normalizePredictFunAddress } from "@/lib/predictfun/userAddress";

export type PredictFunOpenOrder = {
  /** Order id: what POST /orders/remove takes. */
  id: string;
  hash: string;
  marketId: string;
  side: "buy" | "sell";
  /** Outcome token (the market outcome's `onChainId`). */
  tokenId: string;
  /** Limit price, 0–1. */
  price01: number;
  /** Order size and the part already filled, in shares. */
  shares: number;
  filledShares: number;
  strategy: string;
  isNegRisk: boolean;
  isYieldBearing: boolean;
  maker: string;
};

/** "Remove up to 100 orders" per request. */
export const PREDICT_FUN_REMOVE_ORDERS_MAX = 100;

function toBigInt(v: unknown): bigint | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!/^\d+$/.test(s)) return null;
  try {
    return BigInt(s);
  } catch {
    return null;
  }
}

function weiToShares(wei: bigint | null): number {
  return wei == null ? 0 : Number(wei) / 1e18;
}

/** Price of a signed order: USDT per share (maker/taker for a buy, taker/maker for a sell). */
export function predictFunOrderPrice01(order: { side?: unknown; makerAmount?: unknown; takerAmount?: unknown }): number {
  const maker = toBigInt(order?.makerAmount);
  const taker = toBigInt(order?.takerAmount);
  if (maker == null || taker == null) return 0;
  const isSell = Number(order?.side) === 1;
  const usdt = isSell ? taker : maker;
  const shares = isSell ? maker : taker;
  if (shares <= BigInt(0)) return 0;
  // 6 decimals of price is plenty for display (prices are 0.01 / 0.001 steps)
  return Number((usdt * BigInt(1_000_000)) / shares) / 1_000_000;
}

function rowsOf(body: unknown): any[] {
  if (Array.isArray(body)) return body;
  const data = (body as { data?: unknown } | null)?.data;
  if (Array.isArray(data)) return data;
  return [];
}

/**
 * Still-open orders from GET /v1/orders, newest first as the API returns them. `owner` (wallet or Predict account)
 * drops anything signed by someone else; `marketId` keeps one market's orders.
 */
export function parsePredictFunOpenOrders(
  body: unknown,
  opts: { owner?: string | null; marketId?: string | number | null } = {}
): PredictFunOpenOrder[] {
  const owner = normalizePredictFunAddress(opts.owner ?? null);
  const marketFilter = opts.marketId != null && String(opts.marketId).trim() ? String(opts.marketId).trim() : null;
  const out: PredictFunOpenOrder[] = [];
  for (const raw of rowsOf(body)) {
    const order = raw?.order ?? {};
    const status = String(raw?.status ?? "OPEN").toUpperCase();
    if (status !== "OPEN") continue;
    const id = String(raw?.id ?? "").trim();
    if (!id) continue;
    const maker = String(order?.maker ?? order?.signer ?? "").trim();
    if (owner) {
      const m = normalizePredictFunAddress(order?.maker);
      const s = normalizePredictFunAddress(order?.signer);
      if (m !== owner && s !== owner) continue;
    }
    const marketId = String(raw?.marketId ?? raw?.market?.id ?? "").trim();
    if (marketFilter && marketId !== marketFilter) continue;
    const side: "buy" | "sell" = Number(order?.side) === 1 ? "sell" : "buy";
    const sizeWei =
      toBigInt(raw?.amount) ?? toBigInt(side === "buy" ? order?.takerAmount : order?.makerAmount);
    out.push({
      id,
      hash: String(order?.hash ?? raw?.hash ?? "").trim(),
      marketId,
      side,
      tokenId: String(order?.tokenId ?? "").trim(),
      price01: predictFunOrderPrice01(order),
      shares: weiToShares(sizeWei),
      filledShares: weiToShares(toBigInt(raw?.amountFilled)),
      strategy: String(raw?.strategy ?? "LIMIT").toUpperCase(),
      isNegRisk: Boolean(raw?.isNegRisk),
      isYieldBearing: Boolean(raw?.isYieldBearing),
      maker,
    });
  }
  return out;
}

/** Body for POST /v1/orders/remove: `{ data: { ids } }`, 1–100 distinct ids. */
export function predictFunRemoveOrdersBody(ids: readonly unknown[]): { data: { ids: string[] } } {
  const clean = [...new Set(ids.map((x) => String(x ?? "").trim()).filter(Boolean))];
  if (clean.length === 0) throw new Error("No order to cancel.");
  if (clean.length > PREDICT_FUN_REMOVE_ORDERS_MAX) {
    throw new Error(`Cancel at most ${PREDICT_FUN_REMOVE_ORDERS_MAX} orders at a time.`);
  }
  return { data: { ids: clean } };
}

export type PredictFunRemoveResult = {
  removed: string[];
  noop: string[];
  rejected: string[];
  /** Every requested id is gone from the book (removed now, or already filled / cancelled). */
  done: boolean;
  /** What to tell the user, or null when every order was cancelled. */
  message: string | null;
};

function idList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String((x as { id?: unknown })?.id ?? x ?? "").trim()).filter(Boolean);
}

/** Reads the remove response (`{ success, removed, noop, rejected }`; also accepted under `data`). */
export function readPredictFunRemoveResult(body: unknown, requestedIds: readonly string[]): PredictFunRemoveResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const src = (Array.isArray(b.removed) || Array.isArray(b.noop) || Array.isArray(b.rejected)
    ? b
    : ((b.data as Record<string, unknown> | undefined) ?? {})) as Record<string, unknown>;
  const removed = idList(src.removed);
  const noop = idList(src.noop);
  const rejected = idList(src.rejected);
  const settled = new Set([...removed, ...noop]);
  const done = requestedIds.length > 0 && requestedIds.every((id) => settled.has(String(id)));
  let message: string | null = null;
  if (rejected.length > 0) {
    message = "This market locks new orders for a few seconds. Try cancelling again shortly.";
  } else if (!done) {
    message = "Predict.fun didn't confirm the cancel. Check your open orders and try again.";
  } else if (removed.length === 0 && noop.length > 0) {
    message = "This order already filled or was cancelled.";
  }
  return { removed, noop, rejected, done, message };
}

export type PredictFunOrderState = {
  /** OPEN, FILLED, CANCELLED, EXPIRED or INVALIDATED (order-lifecycle), or null when unknown. */
  status: string | null;
  /** amountFilled / amount, 0–1, or null when the sizes are missing. */
  filledFraction: number | null;
};

/** GET /v1/orders/{hash}: the order's status and how much of it filled. */
export function readPredictFunOrderState(body: unknown): PredictFunOrderState {
  const b = (body ?? {}) as Record<string, any>;
  const row = b.data && typeof b.data === "object" && !Array.isArray(b.data) ? b.data : b;
  const status = typeof row?.status === "string" && row.status.trim() ? row.status.trim().toUpperCase() : null;
  const amount = toBigInt(row?.amount);
  const filled = toBigInt(row?.amountFilled);
  const filledFraction =
    amount != null && filled != null && amount > BigInt(0)
      ? Math.min(1, Number((filled * BigInt(10_000)) / amount) / 10_000)
      : null;
  return { status, filledFraction };
}

const FINAL_ORDER_STATUSES = new Set(["FILLED", "CANCELLED", "EXPIRED", "INVALIDATED"]);

export function isPredictFunOrderFinal(status: string | null): boolean {
  return !!status && FINAL_ORDER_STATUSES.has(status);
}

/**
 * Right after POST /orders (201 = accepted, not filled): read the order a few times until it is final or partly
 * filled, so the ticket can say "filled" or "didn't fill" instead of guessing. Returns the last state read.
 */
export async function pollPredictFunOrderState(
  read: () => Promise<PredictFunOrderState | null>,
  opts: { tries?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<PredictFunOrderState> {
  const tries = opts.tries ?? 6;
  const delayMs = opts.delayMs ?? 1200;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: PredictFunOrderState = { status: null, filledFraction: null };
  for (let i = 0; i < tries; i++) {
    await sleep(delayMs);
    const state = await read().catch(() => null);
    if (state) last = state;
    if (isPredictFunOrderFinal(last.status)) break;
  }
  return last;
}

/** Outcome name of an order's token in its market (`outcomes[].onChainId`), e.g. "Yes". */
export function predictFunOrderOutcomeName(
  tokenId: string,
  market: { outcomes?: { onChainId?: unknown; name?: unknown }[] } | null | undefined
): string | null {
  const outs = Array.isArray(market?.outcomes) ? market!.outcomes! : [];
  const hit = outs.find((o) => String(o?.onChainId ?? "").trim() === String(tokenId).trim());
  const name = String(hit?.name ?? "").trim();
  return name || null;
}
