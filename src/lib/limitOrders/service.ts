/**
 * Persist and cancel Base limit orders. Signed terms are immutable.
 * Fills are submitted by the watcher after a fresh route meets the signed limit.
 */
import { getAddress, verifyTypedData } from "viem";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/apiError";
import { BASE_CHAIN_ID, type Address } from "@/lib/contracts/trading";
import { requireActiveWallet } from "@/lib/trading/wallets";
import { getTokenInfo } from "@/lib/trading/market";
import { readBalances } from "@/lib/trading/chain";
import { reservedCovers } from "./fillRules";
import {
  assessLimitEligibility,
  loadLimitSnapshot,
  quoteAddress,
  reviewGuard,
} from "./eligibility";
import type { LimitQuoteSymbol } from "./math";
import {
  effectiveLimit,
  expiryMs,
  minOutputRaw,
  parseCapInput,
  parsePositiveDecimal,
  quoteDecimals,
  isNativeQuote,
  type LimitMode,
  type LimitSide,
} from "./math";
import { encryptSignature } from "./crypto";
import { currentFeeBps, limitOrdersEnabled, walletInCanary } from "./flags";
import { recordLimitNotice } from "./notices";
import {
  LIMIT_ORDER_EXECUTOR,
  isSignature,
  limitOrderTypedData,
  type LimitOrderMessage,
} from "./typedData";

export const LIMIT_EXPIRIES = ["1h", "24h", "7d", "30d"] as const;
export type LimitExpiry = (typeof LIMIT_EXPIRIES)[number];

export interface LimitLevelInput {
  side: LimitSide;
  mode: LimitMode;
  quote: LimitQuoteSymbol;
  inputRaw: string;
  target: string;
  priceGuard: string;
  minOutRaw: string;
  recipient: string;
  feeCeilingBps: string;
  executor: string;
  expiry: LimitExpiry;
  expiryUnix: string;
  nonce: string;
  signature: string;
}

export interface CreateLimitOrdersInput {
  tokenAddress: string;
  idempotencyKey: string;
  levels: LimitLevelInput[];
}

const OPEN = ["OPEN", "CHECKING", "PAUSED"] as const;
const TERMINAL = ["FILLED", "EXPIRED", "CANCELLED", "FAILED"] as const;

export async function previewLimitOrder(tokenAddress: string, quote: LimitQuoteSymbol, mode: LimitMode) {
  const snapshot = await loadLimitSnapshot(tokenAddress, quote);
  return {
    ...assessLimitEligibility(snapshot, mode),
    feeBps: currentFeeBps(),
    executor: LIMIT_ORDER_EXECUTOR,
    enabled: limitOrdersEnabled(),
  };
}

export async function createLimitOrders(userId: string, input: CreateLimitOrdersInput) {
  if (!limitOrdersEnabled()) throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Limit orders are not enabled yet.");
  if (!input.levels.length || input.levels.length > 8) {
    throw new ApiError(400, "VALIDATION_FAILED", "Add between 1 and 8 levels.");
  }
  const wallet = await requireActiveWallet(userId);
  if (!walletInCanary(wallet)) throw new ApiError(403, "FORBIDDEN", "This wallet is outside the current limit-order canary.");
  const token = getAddress(input.tokenAddress);
  const info = await getTokenInfo(token);
  if (!info) throw new ApiError(422, "TOKEN_BLOCKED", "This contract is not a readable Base token.");

  const existing = await prisma.limitOrderGroup.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
    include: { orders: true },
  });
  if (existing) return presentGroup(existing);

  const group = await prisma.limitOrderGroup.create({
    data: {
      userId,
      walletAddress: wallet.toLowerCase(),
      tokenAddress: token.toLowerCase(),
      idempotencyKey: input.idempotencyKey,
    },
  });

  const created = [];
  const failed: { index: number; error: string }[] = [];
  for (let index = 0; index < input.levels.length; index++) {
    try {
      await assertReservations(wallet, token, [input.levels[index]]);
      created.push(await createOne(userId, group.id, wallet, token, info.decimals, info.symbol, info.name, input.levels[index]));
    } catch (err) {
      failed.push({ index, error: err instanceof ApiError ? err.message : "This level could not be opened." });
    }
  }
  if (!created.length) {
    await prisma.limitOrderGroup.delete({ where: { id: group.id } }).catch(() => undefined);
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", failed[0]?.error || "No level could be opened.");
  }
  return { groupId: group.id, orders: created, failed };
}

async function createOne(
  userId: string,
  groupId: string,
  wallet: Address,
  token: Address,
  tokenDecimals: number,
  tokenSymbol: string,
  tokenName: string,
  level: LimitLevelInput,
) {
  const quote = level.quote;
  const snapshot = await loadLimitSnapshot(token, quote);
  const eligibility = assessLimitEligibility(snapshot, level.mode);
  if (level.mode === "price" && !eligibility.priceOrders) {
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", eligibility.reasons[0] || "Price orders are unavailable.");
  }
  if (level.mode === "cap" && !eligibility.capOrders) {
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", eligibility.reasons[0] || "Cap orders are unavailable.");
  }

  const target = level.mode === "cap" ? parseCapInput(level.target) : parsePositiveDecimal(level.target);
  if (target == null) throw new ApiError(400, "VALIDATION_FAILED", "Enter a valid target.");
  const targetText = String(target);
  const guard =
    level.mode === "cap"
      ? reviewGuard(snapshot, Number(target))
      : parsePositiveDecimal(level.target);
  if (!guard) throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", "Could not set the signed price guard.");

  const decimals = quoteDecimals(quote);
  const inputRaw = BigInt(level.inputRaw);
  const minOut = minOutputRaw(
    inputRaw,
    level.side === "buy" ? decimals : tokenDecimals,
    level.side === "buy" ? tokenDecimals : decimals,
    guard,
    level.side,
  );
  if (minOut <= BigInt(0)) throw new ApiError(400, "VALIDATION_FAILED", "The order size is too small for this limit.");

  const expiry = Number(level.expiryUnix);
  const maxExpiry = Math.floor((Date.now() + expiryMs(level.expiry) + 5 * 60 * 1000) / 1000);
  const minExpiry = Math.floor(Date.now() / 1000) + 30;
  if (!Number.isInteger(expiry) || expiry < minExpiry || expiry > maxExpiry) {
    throw new ApiError(400, "VALIDATION_FAILED", "The order expiry is not valid.");
  }
  if (level.priceGuard !== guard) {
    throw new ApiError(409, "QUOTE_EXPIRED", "The price guard changed. Review and sign again.");
  }
  if (level.minOutRaw !== minOut.toString()) {
    throw new ApiError(409, "QUOTE_EXPIRED", "The minimum received changed. Review and sign again.");
  }
  if (getAddress(level.recipient) !== wallet) {
    throw new ApiError(400, "VALIDATION_FAILED", "The recipient must be the signing wallet.");
  }
  if (level.executor !== LIMIT_ORDER_EXECUTOR) {
    throw new ApiError(400, "VALIDATION_FAILED", "The permitted executor is not valid.");
  }
  const feeCeiling = Number(level.feeCeilingBps);
  if (!Number.isInteger(feeCeiling) || feeCeiling < currentFeeBps() || feeCeiling > 300) {
    throw new ApiError(400, "VALIDATION_FAILED", "The fee ceiling is not valid.");
  }

  const message: LimitOrderMessage = {
    wallet,
    chainId: BASE_CHAIN_ID,
    token,
    quote: quoteAddress(quote),
    side: level.side,
    mode: level.mode,
    inputRaw: level.inputRaw,
    target: targetText,
    priceGuard: guard,
    minOutRaw: minOut.toString(),
    recipient: wallet,
    feeCeilingBps: String(feeCeiling),
    executor: LIMIT_ORDER_EXECUTOR,
    expiry: String(expiry),
    nonce: level.nonce,
  };
  if (!isSignature(level.signature)) throw new ApiError(400, "VALIDATION_FAILED", "Sign the order with your wallet.");
  const typed = limitOrderTypedData(message);
  const valid = await verifyTypedData({
    address: wallet,
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
    signature: level.signature,
  });
  if (!valid) throw new ApiError(403, "FORBIDDEN", "The signature does not match this order.");

  const row = await prisma.limitOrder.create({
    data: {
      userId,
      groupId,
      walletAddress: wallet.toLowerCase(),
      chainId: BASE_CHAIN_ID,
      tokenAddress: token.toLowerCase(),
      tokenSymbol,
      tokenName,
      tokenDecimals,
      quoteSymbol: quote,
      quoteAddress: quoteAddress(quote).toLowerCase(),
      side: level.side === "buy" ? "BUY" : "SELL",
      mode: level.mode === "cap" ? "CAP" : "PRICE",
      inputRaw: level.inputRaw,
      target: targetText,
      priceGuard: guard,
      minOutRaw: minOut.toString(),
      expiryAt: new Date(expiry * 1000),
      nonce: level.nonce,
      signature: encryptSignature(level.signature),
      recipient: wallet.toLowerCase(),
      feeCeilingBps: feeCeiling,
      executor: LIMIT_ORDER_EXECUTOR,
      status: "OPEN",
    },
  });
  return presentOrder(row);
}

export async function listLimitOrders(
  userId: string,
  filters: { tokenAddress?: string; side?: string; status?: string; history?: boolean } = {},
) {
  const wallet = await requireActiveWallet(userId);
  const rows = await prisma.limitOrder.findMany({
    where: {
      userId,
      walletAddress: wallet.toLowerCase(),
      ...(filters.tokenAddress ? { tokenAddress: filters.tokenAddress.toLowerCase() } : {}),
      ...(filters.side === "buy" || filters.side === "sell" ? { side: filters.side === "buy" ? "BUY" : "SELL" } : {}),
      ...(filters.status ? { status: filters.status.toUpperCase() as never } : {}),
      ...(filters.history ? { status: { in: [...TERMINAL] } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return { orders: rows.map(presentOrder) };
}

export async function getLimitOrder(userId: string, orderId: string) {
  const wallet = await requireActiveWallet(userId);
  const row = await prisma.limitOrder.findFirst({
    where: { id: orderId, userId },
    include: { attempts: { orderBy: { createdAt: "desc" }, take: 40 } },
  });
  if (!row) throw new ApiError(404, "NOT_FOUND", "Order not found.");
  if (row.walletAddress !== wallet.toLowerCase()) throw new ApiError(403, "FORBIDDEN", "That order belongs to another wallet.");
  return {
    order: presentOrder(row),
    timeline: row.attempts.map((attempt) => ({
      at: attempt.createdAt.toISOString(),
      priceUsd: attempt.priceUsd,
      circulatingMarketCap: attempt.circulatingMarketCap,
      circulatingSupply: attempt.circulatingSupply,
      quoteUsd: attempt.quoteUsd,
      source: attempt.source,
      sourceAgeMs: attempt.sourceAgeMs,
      blockNumber: attempt.blockNumber,
      supplyDefinition: attempt.supplyDefinition,
      decision: attempt.decision,
    })),
  };
}

export async function cancelLimitOrder(userId: string, orderId: string) {
  const wallet = await requireActiveWallet(userId);
  const row = await prisma.limitOrder.findFirst({ where: { id: orderId, userId } });
  if (!row) throw new ApiError(404, "NOT_FOUND", "Order not found.");
  if (row.walletAddress !== wallet.toLowerCase()) throw new ApiError(403, "FORBIDDEN", "That order belongs to another wallet.");
  if (row.status === "SUBMITTED" || row.status === "CONFIRMING") {
    const pending = await prisma.limitOrder.update({
      where: { id: row.id },
      data: { cancelRequested: true, statusReason: "Cancel pending until the in-flight fill is final.", revision: { increment: 1 } },
    });
    return presentOrder(pending);
  }
  if (!OPEN.includes(row.status as (typeof OPEN)[number])) {
    throw new ApiError(409, "IN_PROGRESS", "This order can no longer be cancelled.");
  }
  const claimed = await prisma.limitOrder.updateMany({
    where: { id: row.id, userId, status: { in: [...OPEN] } },
    data: { status: "CANCELLED", cancelledAt: new Date(), statusReason: "Cancelled by you.", revision: { increment: 1 } },
  });
  if (claimed.count !== 1) {
    const latest = await prisma.limitOrder.findUniqueOrThrow({ where: { id: row.id } });
    if (latest.status === "SUBMITTED" || latest.status === "CONFIRMING") {
      const pending = await prisma.limitOrder.update({
        where: { id: row.id },
        data: { cancelRequested: true, statusReason: "Cancel pending until the in-flight fill is final." },
      });
      return presentOrder(pending);
    }
    throw new ApiError(409, "IN_PROGRESS", "A fill is already in progress.");
  }
  await recordLimitNotice(userId, row.id, "CANCELLED", "Limit order cancelled.");
  const updated = await prisma.limitOrder.findUniqueOrThrow({ where: { id: row.id } });
  return presentOrder(updated);
}

export async function cancelAllLimitOrders(userId: string, tokenAddress?: string) {
  const wallet = await requireActiveWallet(userId);
  const open = await prisma.limitOrder.findMany({
    where: {
      userId,
      walletAddress: wallet.toLowerCase(),
      status: { in: [...OPEN] },
      ...(tokenAddress ? { tokenAddress: tokenAddress.toLowerCase() } : {}),
    },
    select: { id: true },
  });
  const result = await prisma.limitOrder.updateMany({
    where: { id: { in: open.map((row) => row.id) }, status: { in: [...OPEN] } },
    data: { status: "CANCELLED", cancelledAt: new Date(), statusReason: "Cancelled by you.", revision: { increment: 1 } },
  });
  for (const row of open) await recordLimitNotice(userId, row.id, "CANCELLED", "Limit order cancelled.");
  return { cancelled: result.count };
}

export async function replaceLimitOrder(userId: string, orderId: string) {
  const cancelled = await cancelLimitOrder(userId, orderId);
  if (cancelled.status !== "CANCELLED") {
    throw new ApiError(409, "IN_PROGRESS", "Replace is available after the previous order cannot fill.");
  }
  return { replaced: cancelled, consent: "Sign a new order after reviewing the replacement." };
}

function presentGroup(group: { id: string; orders: Parameters<typeof presentOrder>[0][] }) {
  return { groupId: group.id, orders: group.orders.map(presentOrder), failed: [] as { index: number; error: string }[] };
}

export function presentOrder(row: {
  id: string;
  groupId: string;
  tokenAddress: string;
  tokenSymbol: string;
  quoteSymbol: string;
  side: string;
  mode: string;
  inputRaw: string;
  target: string;
  priceGuard: string;
  minOutRaw: string;
  status: string;
  statusReason: string | null;
  expiryAt: Date;
  lastCheckAt: Date | null;
  lastCheckNote: string | null;
  createdAt: Date;
  fillTxHash?: string | null;
  fillTokenRaw?: string | null;
  fillQuoteRaw?: string | null;
  fillFeeRaw?: string | null;
  fillGasWei?: string | null;
  fillAvgPrice?: string | null;
  filledAt?: Date | null;
  tokenDecimals?: number;
  cancelRequested?: boolean;
  revision?: number;
  recipient?: string | null;
  feeCeilingBps?: number;
}) {
  const remainingMs = Math.max(0, row.expiryAt.getTime() - Date.now());
  return {
    id: row.id,
    groupId: row.groupId,
    tokenAddress: row.tokenAddress,
    tokenSymbol: row.tokenSymbol,
    quoteSymbol: row.quoteSymbol,
    side: row.side.toLowerCase(),
    mode: row.mode.toLowerCase(),
    inputRaw: row.inputRaw,
    target: row.target,
    priceGuard: row.priceGuard,
    minOutRaw: row.minOutRaw,
    status: row.status,
    statusReason: row.statusReason,
    expiryAt: row.expiryAt.toISOString(),
    remainingMs,
    lastCheckAt: row.lastCheckAt?.toISOString() ?? null,
    lastCheckNote: row.lastCheckNote,
    createdAt: row.createdAt.toISOString(),
    fillTxHash: row.fillTxHash ?? null,
    fillTokenRaw: row.fillTokenRaw ?? null,
    fillQuoteRaw: row.fillQuoteRaw ?? null,
    fillFeeRaw: row.fillFeeRaw ?? null,
    fillGasWei: row.fillGasWei ?? null,
    fillAvgPrice: row.fillAvgPrice ?? null,
    filledAt: row.filledAt?.toISOString() ?? null,
    tokenDecimals: row.tokenDecimals ?? null,
    cancelRequested: Boolean(row.cancelRequested),
    revision: row.revision ?? 1,
    recipient: row.recipient ?? null,
    feeCeilingBps: row.feeCeilingBps ?? 0,
  };
}

async function assertReservations(wallet: Address, token: Address, levels: LimitLevelInput[]) {
  const quote = levels[0]?.quote;
  if (!quote || levels.some((level) => level.quote !== quote || level.side !== levels[0].side)) {
    throw new ApiError(400, "VALIDATION_FAILED", "Use one side and one quote asset per review.");
  }
  const sellToken = levels[0].side === "buy" ? quoteAddress(quote) : token;
  const open = await prisma.limitOrder.findMany({
    where: {
      walletAddress: wallet.toLowerCase(),
      status: { in: ["OPEN", "CHECKING", "PAUSED", "SUBMITTED", "CONFIRMING"] },
      ...(levels[0].side === "buy" ? { quoteAddress: sellToken.toLowerCase(), side: "BUY" } : { tokenAddress: token.toLowerCase(), side: "SELL" }),
    },
    select: { inputRaw: true },
  });
  const reserved = open.reduce((sum, row) => sum + BigInt(row.inputRaw), BigInt(0));
  const next = levels.reduce((sum, level) => sum + BigInt(level.inputRaw), BigInt(0));
  const balances = await readBalances(wallet, [sellToken]);
  const gasReserve = BigInt(200_000_000_000_000);
  const nativeQuote = levels[0].side === "buy" && isNativeQuote(quote);
  const available = nativeQuote
    ? (balances.native > gasReserve ? balances.native - gasReserve : BigInt(0))
    : (balances.tokens.get(sellToken.toLowerCase()) ?? BigInt(0));
  if (!reservedCovers(available, reserved, next)) {
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", "Open orders already reserve more than this wallet holds.");
  }
}

export { effectiveLimit };
