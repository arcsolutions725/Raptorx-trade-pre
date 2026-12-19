/**
 * Buy/Sell through 0x: indicative price, firm quote (with exact-amount
 * approval when needed), and confirmation from the chain.
 */
import { randomUUID } from "node:crypto";
import {
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  keccak256,
  type Hex,
} from "viem";
import type { Prisma, SwapQuote as QuoteRow, Trade as TradeRow } from "@prisma/client";
import {
  BASE_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  PAY_TOKENS,
  PAY_TOKEN_MESSAGE,
  explorerTxUrl,
  findPayToken,
  type Address,
  type SwapConfirmResponse,
  type SwapFee,
  type SwapPrice,
  type SwapQuote,
  type SwapRoute,
  type TokenInfo,
  type TradeSide,
  type swapRequestSchema,
} from "@/lib/contracts/trading";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApiError, describeError } from "@/lib/http/apiError";
import { calculateProfitBonus, calculateSwapPoints } from "@/lib/points/swapPoints";
import { applyTrade, replayTrades } from "@/lib/pnl/averageCost";
import { roundPrice, roundUsd, tokenAmount } from "@/lib/pnl/present";
import { baseClient, isNative, readBalances } from "./chain";
import { ALLOWANCE_HOLDER, QUOTE_TTL_SECONDS, WETH_BASE, swapFeeConfig, type FeeConfig } from "./config";
import { sig6, units, usdValue } from "./format";
import { getMarkets, getTokenInfo, payTokenPriceUsd } from "./market";
import { assessRisk, isBlockedToken } from "./risk";
import { matchTransaction, tradedAmounts, type QuoteForVerify } from "./verify";
import {
  zeroExPrice,
  zeroExQuote,
  type ZeroExFee,
  type ZeroExRequest,
  type ZeroExResult,
  type ZeroExRoute,
} from "./zeroex";
import { presentTrade } from "./trades";

type SwapInput = z.output<typeof swapRequestSchema>;

export interface SwapContext {
  side: TradeSide;
  token: TokenInfo;
  payToken: TokenInfo;
  sellToken: TokenInfo;
  buyToken: TokenInfo;
  sellAmount: bigint;
  slippageBps: number;
  taker: Address;
  fee: FeeConfig | null;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The route in symbols, starting and ending with the tokens the user chose. */
export function presentRoute(
  ctx: Pick<SwapContext, "sellToken" | "buyToken">,
  route: ZeroExRoute | null,
): SwapRoute | null {
  if (!route) return null;
  const hop = (address: string): string | null => {
    for (const t of [ctx.sellToken, ctx.buyToken]) if (same(t.address, address)) return t.symbol;
    const known = same(address, WETH_BASE) ? "WETH" : findPayToken(address)?.symbol;
    if (known) return known;
    // A third token can't pass itself off as one of the known ones.
    const symbol = route.symbols.get(address);
    if (!symbol) return null;
    return /^(w?eth|usdc)$/i.test(symbol) || [ctx.sellToken, ctx.buyToken].some((t) => same(t.symbol, symbol))
      ? `${address.slice(0, 6)}…${address.slice(-4)}`
      : symbol;
  };
  const path = route.path.map((a) => hop(a) ?? `${a.slice(0, 6)}…${a.slice(-4)}`);
  if (isNative(ctx.sellToken.address)) path.unshift(ctx.sellToken.symbol);
  if (isNative(ctx.buyToken.address)) path.push(ctx.buyToken.symbol);
  // Anything that doesn't go from the one to the other isn't shown.
  if (path[0] !== ctx.sellToken.symbol || path[path.length - 1] !== ctx.buyToken.symbol) return null;
  return { path, sources: route.sources };
}

export async function prepareSwap(input: SwapInput, taker: Address, defaultSlippageBps: number): Promise<SwapContext> {
  if (isBlockedToken(input.token)) {
    throw new ApiError(403, "TOKEN_BLOCKED", "Trading this token is blocked on RaptorX.");
  }
  const payToken = findPayToken(input.payToken);
  if (!payToken) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { payToken: PAY_TOKEN_MESSAGE });
  let token: TokenInfo | null;
  try {
    token = await getTokenInfo(input.token);
  } catch (err) {
    console.error("[swap] token lookup failed:", describeError(err));
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
  }
  if (!token) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { token: "Not a token on Base" });

  const [sellToken, buyToken] = input.side === "buy" ? [payToken, token] : [token, payToken];
  return {
    side: input.side,
    token,
    payToken,
    sellToken,
    buyToken,
    sellAmount: BigInt(input.amount),
    slippageBps: input.slippageBps ?? defaultSlippageBps,
    taker,
    fee: swapFeeConfig(),
  };
}

function zeroExRequest(ctx: SwapContext): ZeroExRequest {
  return {
    sellToken: ctx.sellToken.address,
    buyToken: ctx.buyToken.address,
    sellAmount: ctx.sellAmount,
    taker: ctx.taker,
    slippageBps: ctx.slippageBps,
    fee: ctx.fee,
    feeToken: ctx.payToken.address,
  };
}

async function buildPrice(ctx: SwapContext, zx: ZeroExResult): Promise<SwapPrice> {
  const [markets, payPrice, ethPrice, balances] = await Promise.all([
    getMarkets([ctx.token.address]),
    payTokenPriceUsd(ctx.payToken.address),
    payTokenPriceUsd(NATIVE_ETH_ADDRESS),
    readBalances(ctx.taker, [ctx.sellToken.address]).catch((err) => {
      console.warn("[swap] balance read failed:", describeError(err));
      return null;
    }),
  ]);
  const market = markets.get(ctx.token.address.toLowerCase());
  const tokenPrice = market?.priceUsd ?? null;
  const priceOf = (t: TokenInfo) => (same(t.address, ctx.payToken.address) ? payPrice : tokenPrice);

  const feeToken = (address: string): TokenInfo | null =>
    same(address, ctx.payToken.address) ? ctx.payToken : same(address, ctx.token.address) ? ctx.token : null;
  // Fee bps relative to the gross amount in the fee's token.
  const grossIn = (t: TokenInfo) =>
    same(t.address, ctx.sellToken.address)
      ? zx.sellAmount
      : zx.buyAmount + (zx.integratorFee?.amount ?? BigInt(0)) + (zx.zeroExFee?.amount ?? BigInt(0));
  const toFee = (f: ZeroExFee | null, fixedBps: number | null): SwapFee | null => {
    if (!f || f.amount <= BigInt(0)) return null;
    const t = feeToken(f.token);
    if (!t) return null;
    const gross = grossIn(t);
    const bps = fixedBps ?? (gross > BigInt(0) ? Math.round(Number((f.amount * BigInt(1_000_000)) / gross) / 100) : 0);
    const value = usdValue(f.amount, t.decimals, priceOf(t));
    return { bps, amount: tokenAmount(f.amount, t.decimals), token: t, valueUsd: value == null ? null : roundUsd(value) };
  };
  const platform = toFee(zx.integratorFee, ctx.fee?.bps ?? null);
  const router = toFee(zx.zeroExFee, null);

  const sellUnits = units(zx.sellAmount, ctx.sellToken.decimals);
  const buyUnits = units(zx.buyAmount, ctx.buyToken.decimals);
  const sellUsd = usdValue(zx.sellAmount, ctx.sellToken.decimals, priceOf(ctx.sellToken));
  const buyUsd = usdValue(zx.buyAmount, ctx.buyToken.decimals, priceOf(ctx.buyToken));
  const feesUsd = (platform?.valueUsd ?? 0) + (router?.valueUsd ?? 0);
  const priceImpactBps =
    sellUsd && sellUsd > 0 && buyUsd != null ? Math.max(0, Math.round((1 - (buyUsd + feesUsd) / sellUsd) * 10_000)) : null;

  const approvalRequired = !isNative(ctx.sellToken.address) && zx.allowanceShortfall != null;

  const gasWei = zx.totalNetworkFeeWei ?? BigInt(0);
  let availableRaw: bigint;
  let sufficient: boolean;
  if (balances) {
    const sellBal = isNative(ctx.sellToken.address)
      ? balances.native
      : (balances.tokens.get(ctx.sellToken.address.toLowerCase()) ?? BigInt(0));
    availableRaw = sellBal;
    sufficient = isNative(ctx.sellToken.address)
      ? balances.native >= ctx.sellAmount + gasWei
      : sellBal >= ctx.sellAmount && balances.native >= gasWei;
  } else {
    availableRaw = zx.balanceShortfall?.actual ?? ctx.sellAmount;
    sufficient = zx.balanceShortfall == null;
  }

  const isBuy = ctx.side === "buy";
  return {
    chainId: BASE_CHAIN_ID,
    side: ctx.side,
    sellToken: ctx.sellToken,
    buyToken: ctx.buyToken,
    sellAmount: tokenAmount(zx.sellAmount, ctx.sellToken.decimals),
    buyAmount: tokenAmount(zx.buyAmount, ctx.buyToken.decimals),
    minBuyAmount: tokenAmount(zx.minBuyAmount, ctx.buyToken.decimals),
    slippageBps: ctx.slippageBps,
    rate: sellUnits > 0 ? sig6(buyUnits / sellUnits) : "0",
    tokenPriceUsd: tokenPrice == null ? null : roundPrice(tokenPrice),
    priceImpactBps,
    route: presentRoute(ctx, zx.route),
    fees: {
      platform,
      router,
      networkWei: zx.totalNetworkFeeWei?.toString() ?? null,
      networkUsd:
        zx.totalNetworkFeeWei != null && ethPrice != null ? roundUsd(units(zx.totalNetworkFeeWei, 18) * ethPrice) : null,
    },
    approval: approvalRequired
      ? { required: true, spender: ALLOWANCE_HOLDER, token: ctx.sellToken.address, amount: ctx.sellAmount.toString() }
      : { required: false, spender: null, token: null, amount: null },
    balance: { sufficient, available: tokenAmount(availableRaw, ctx.sellToken.decimals) },
    risk: assessRisk({
      liquidityUsd: market?.liquidityUsd ?? null,
      pairCreatedAt: market?.pairCreatedAt ?? null,
      sellTaxBps: isBuy ? zx.taxes.buyTokenSellBps : zx.taxes.sellTokenSellBps,
      buyTaxBps: isBuy ? zx.taxes.buyTokenBuyBps : 0,
      priceImpactBps,
    }),
  };
}

export async function swapPrice(ctx: SwapContext): Promise<SwapPrice> {
  return buildPrice(ctx, await zeroExPrice(zeroExRequest(ctx)));
}

const stillConfirming = () =>
  new ApiError(503, "UPSTREAM_UNAVAILABLE", "Your approval is still confirming. Trying again shortly.");

/**
 * Waits for the approval the user just sent. It must already be visible on
 * Base (a few seconds at most) and come from their wallet to the token being
 * sold before the server waits up to 20 s for it to be mined, so a random
 * hash can't hold a request open.
 */
async function waitForApproval(ctx: SwapContext, hash: Hex): Promise<void> {
  const c = baseClient();
  let tx = null;
  for (let i = 0; i < 3 && !tx; i++) {
    tx = await c.getTransaction({ hash }).catch(() => null);
    if (!tx) await new Promise((r) => setTimeout(r, 1_000));
  }
  if (!tx) throw stillConfirming();
  if (!same(tx.from, ctx.taker) || !tx.to || !same(tx.to, ctx.sellToken.address)) {
    throw new ApiError(422, "TX_MISMATCH", "That approval is from another wallet or for another token.");
  }
  let receipt;
  try {
    receipt = await c.waitForTransactionReceipt({ hash, timeout: 20_000, pollingInterval: 1_000 });
  } catch {
    throw stillConfirming();
  }
  if (receipt.status !== "success") {
    throw new ApiError(422, "TX_MISMATCH", "The approval failed. Please approve again.");
  }
}

/** Sum of the quoted fees taken in the pay token (base units). */
function feesInPayToken(ctx: SwapContext, zx: ZeroExResult): bigint {
  let sum = BigInt(0);
  for (const f of [zx.integratorFee, zx.zeroExFee]) {
    if (f && same(f.token, ctx.payToken.address)) sum += f.amount;
  }
  return sum;
}

/** True when the wallet's on-chain allowance for AllowanceHolder covers this sale. */
async function allowanceCovers(ctx: SwapContext): Promise<boolean> {
  try {
    const allowance = await baseClient().readContract({
      address: ctx.sellToken.address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [ctx.taker, ALLOWANCE_HOLDER],
    });
    return allowance >= ctx.sellAmount;
  } catch (err) {
    console.warn("[swap] allowance read failed:", describeError(err));
    return false;
  }
}

/**
 * The firm quote right after the approval just mined. 0x reads allowances on its own node, which can be a
 * block or two behind, so it may still report the allowance as missing: the app then said "The approval
 * hasn't gone through yet. Try again." and every sale (and buy paid with USDC / WETH) took two taps
 * (owner, 2026-12-04). When the allowance is there on chain, 0x gets a few seconds to catch up; if it is
 * still behind, its transaction is used anyway (0x returns it with the allowance warning) and the wallet
 * estimates the gas itself, since 0x couldn't simulate the swap.
 */
async function quoteAfterApproval(ctx: SwapContext): Promise<ZeroExResult> {
  let zx = await zeroExQuote(zeroExRequest(ctx));
  if (!zx.allowanceShortfall || !(await allowanceCovers(ctx))) return zx;
  for (let i = 0; i < 3 && zx.allowanceShortfall; i++) {
    await new Promise((r) => setTimeout(r, 1_500));
    zx = await zeroExQuote(zeroExRequest(ctx));
  }
  if (zx.allowanceShortfall && zx.transaction) {
    zx = { ...zx, allowanceShortfall: null, transaction: { ...zx.transaction, gas: null } };
  }
  return zx;
}

export async function createQuote(userId: string, ctx: SwapContext, approvalTxHash?: Hex): Promise<SwapQuote> {
  if (approvalTxHash) await waitForApproval(ctx, approvalTxHash);
  const zx = approvalTxHash ? await quoteAfterApproval(ctx) : await zeroExQuote(zeroExRequest(ctx));
  const price = await buildPrice(ctx, zx);
  const quoteId = `qt_${randomUUID()}`;
  const base = { ...price, quoteId, expiresInSeconds: QUOTE_TTL_SECONDS, taker: ctx.taker };

  if (price.approval.required) {
    // Exact amount only: never an unlimited approval.
    return {
      ...base,
      approvalTransaction: {
        chainId: BASE_CHAIN_ID,
        to: ctx.sellToken.address,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ALLOWANCE_HOLDER, ctx.sellAmount] }),
        value: "0",
        gas: null,
      },
      transaction: null,
    };
  }

  const tx = zx.transaction;
  if (!tx) throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Swaps are temporarily unavailable. Please try again.");
  const payPriceUsd = await payTokenPriceUsd(ctx.payToken.address);
  await prisma.swapQuote.create({
    data: {
      id: quoteId,
      userId,
      walletAddress: ctx.taker.toLowerCase(),
      side: ctx.side === "buy" ? "BUY" : "SELL",
      tokenAddress: ctx.token.address.toLowerCase(),
      tokenSymbol: ctx.token.symbol,
      tokenName: ctx.token.name,
      tokenDecimals: ctx.token.decimals,
      payTokenAddress: ctx.payToken.address.toLowerCase(),
      payPriceUsd,
      sellAmountRaw: zx.sellAmount.toString(),
      buyAmountRaw: zx.buyAmount.toString(),
      minBuyAmountRaw: zx.minBuyAmount.toString(),
      slippageBps: ctx.slippageBps,
      feeBps: ctx.fee?.bps ?? 0,
      feeRaw: feesInPayToken(ctx, zx).toString(),
      txTo: tx.to.toLowerCase(),
      txDataHash: keccak256(tx.data),
      txValue: tx.value.toString(),
      expiresAt: new Date(Date.now() + QUOTE_TTL_SECONDS * 1000),
    },
  });
  return {
    ...base,
    approvalTransaction: null,
    transaction: {
      chainId: BASE_CHAIN_ID,
      to: tx.to,
      data: tx.data,
      value: tx.value.toString(),
      gas: tx.gas?.toString() ?? null,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Confirm                                                                    */
/* -------------------------------------------------------------------------- */

export function quoteForVerify(q: QuoteRow): QuoteForVerify {
  return {
    walletAddress: q.walletAddress,
    side: q.side,
    tokenAddress: q.tokenAddress,
    payTokenAddress: q.payTokenAddress,
    payIsNative: isNative(q.payTokenAddress),
    sellAmountRaw: q.sellAmountRaw,
    minBuyAmountRaw: q.minBuyAmountRaw,
    buyAmountRaw: q.buyAmountRaw,
    txTo: q.txTo,
    txDataHash: q.txDataHash,
    txValue: q.txValue,
  };
}

/** The pending Trade row for a quote and tx, with the quoted amounts. */
function pendingTradeData(q: QuoteRow, txHash: Hex): Prisma.TradeUncheckedCreateInput {
  const pay = findPayToken(q.payTokenAddress) ?? PAY_TOKENS.ETH;
  const isBuy = q.side === "BUY";
  return {
    userId: q.userId,
    quoteId: q.id,
    walletAddress: q.walletAddress,
    side: q.side,
    tokenAddress: q.tokenAddress,
    tokenSymbol: q.tokenSymbol,
    tokenName: q.tokenName,
    tokenDecimals: q.tokenDecimals,
    tokenAmountRaw: isBuy ? q.buyAmountRaw : q.sellAmountRaw,
    payTokenAddress: q.payTokenAddress,
    payTokenSymbol: pay.symbol,
    payTokenDecimals: pay.decimals,
    payAmountRaw: isBuy ? q.sellAmountRaw : q.buyAmountRaw,
    slippageBps: q.slippageBps,
    txHash,
    status: "PENDING",
  };
}

/**
 * What a sale realized, by the portfolio's average-cost rules: the user's earlier confirmed trades of the
 * token are replayed, then this sale. Tokens not bought on RaptorX count for nothing, so they make no profit.
 */
async function saleProfit(
  userId: string,
  tradeId: string,
  tokenAddress: string,
  tokenAmountRaw: bigint,
  valueUsd: number,
): Promise<{ realizedPnlUsd: number; costOfSoldUsd: number }> {
  if (tokenAmountRaw <= BigInt(0)) return { realizedPnlUsd: 0, costOfSoldUsd: 0 };
  const rows: Pick<TradeRow, "side" | "tokenAmountRaw" | "valueUsd" | "confirmedAt" | "createdAt">[] =
    await prisma.trade.findMany({
      where: { userId, tokenAddress: tokenAddress.toLowerCase(), status: "CONFIRMED", id: { not: tradeId } },
      orderBy: { createdAt: "asc" },
      select: { side: true, tokenAmountRaw: true, valueUsd: true, confirmedAt: true, createdAt: true },
    });
  const before = replayTrades(
    rows
      .filter((r) => BigInt(r.tokenAmountRaw || "0") > BigInt(0))
      .map((r) => ({
        side: r.side === "BUY" ? ("buy" as const) : ("sell" as const),
        tokenAmountRaw: BigInt(r.tokenAmountRaw),
        valueUsd: Math.max(0, r.valueUsd ?? 0),
        at: r.confirmedAt ?? r.createdAt,
      })),
  );
  const after = applyTrade(before, { side: "sell", tokenAmountRaw, valueUsd: Math.max(0, valueUsd), at: new Date() });
  return {
    realizedPnlUsd: after.realizedPnlUsd - before.realizedPnlUsd,
    costOfSoldUsd: before.costBasisUsd - after.costBasisUsd,
  };
}

/** Upserts the trade row for this quote (safe against concurrent confirms). */
async function upsertPending(q: QuoteRow, txHash: Hex): Promise<TradeRow> {
  const data = pendingTradeData(q, txHash);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await prisma.trade.upsert({ where: { quoteId: q.id }, create: data, update: {} });
    } catch (err) {
      if ((err as { code?: string })?.code !== "P2002") throw err;
      const byTx = await prisma.trade.findUnique({ where: { txHash } });
      if (byTx && byTx.quoteId !== q.id) {
        throw new ApiError(422, "TX_MISMATCH", "This transaction was already recorded.");
      }
    }
  }
  throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Please try again.");
}

async function respond(trade: TradeRow | null, txHash: string): Promise<SwapConfirmResponse> {
  const logo = trade ? (await getMarkets([trade.tokenAddress])).get(trade.tokenAddress)?.logoUrl ?? null : null;
  return {
    status: trade ? (trade.status.toLowerCase() as SwapConfirmResponse["status"]) : "pending",
    trade: trade ? presentTrade(trade, logo) : null,
    failureReason: trade?.failureReason ?? null,
    explorerUrl: explorerTxUrl(txHash),
  };
}

/** ETH the wallet received in this block: balance change plus the gas it paid. */
async function ethReceivedInBlock(wallet: Address, receipt: { blockNumber: bigint; gasUsed: bigint; effectiveGasPrice: bigint }): Promise<bigint | null> {
  try {
    const c = baseClient();
    const [after, before] = await Promise.all([
      c.getBalance({ address: wallet, blockNumber: receipt.blockNumber }),
      c.getBalance({ address: wallet, blockNumber: receipt.blockNumber - BigInt(1) }),
    ]);
    const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? BigInt(0);
    return after - before + receipt.gasUsed * receipt.effectiveGasPrice + l1Fee;
  } catch (err) {
    console.warn("[swap] ETH balance change unavailable:", describeError(err));
    return null;
  }
}

/** A quote can be confirmed for this long (the swap itself is mined in seconds). */
const QUOTE_CONFIRM_WINDOW_MS = 24 * 3_600_000;

export async function confirmSwap(userId: string, quoteId: string, txHash: Hex): Promise<SwapConfirmResponse> {
  const q = await prisma.swapQuote.findFirst({ where: { id: quoteId, userId }, include: { trade: true } });
  if (!q) throw new ApiError(404, "NOT_FOUND", "Quote not found.");
  if (!q.trade && Date.now() - q.createdAt.getTime() > QUOTE_CONFIRM_WINDOW_MS) {
    throw new ApiError(410, "QUOTE_EXPIRED", "This quote is too old to confirm.");
  }
  if (q.trade && q.trade.txHash !== txHash) {
    throw new ApiError(422, "TX_MISMATCH", "This quote was already used for another transaction.");
  }
  if (q.trade && q.trade.status !== "PENDING") return respond(q.trade, txHash);
  const usedElsewhere = await prisma.trade.findUnique({ where: { txHash } });
  if (usedElsewhere && usedElsewhere.quoteId !== q.id) {
    throw new ApiError(422, "TX_MISMATCH", "This transaction was already recorded.");
  }

  const c = baseClient();
  let tx;
  try {
    tx = await c.getTransaction({ hash: txHash });
  } catch (err) {
    if (err instanceof TransactionNotFoundError) return respond(q.trade, txHash); // not visible yet
    console.error("[swap] getTransaction failed:", describeError(err));
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
  }

  const qv = quoteForVerify(q);
  const match = matchTransaction(qv, { from: tx.from, to: tx.to, input: tx.input, value: tx.value, chainId: tx.chainId });
  if (!match.ok) {
    console.warn(`[swap] confirm rejected for quote ${q.id}: ${match.reason}`);
    throw new ApiError(422, "TX_MISMATCH", "This transaction doesn't match your quote.");
  }

  let receipt;
  try {
    receipt = await c.getTransactionReceipt({ hash: txHash });
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) return respond(await upsertPending(q, txHash), txHash);
    console.error("[swap] getTransactionReceipt failed:", describeError(err));
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
  }

  const pending = await upsertPending(q, txHash);
  let update: Prisma.TradeUpdateManyMutationInput;
  let points = 0;
  let valueUsd: number | null = null;

  if (receipt.status !== "success") {
    update = {
      status: "FAILED",
      failureReason: "The swap didn't go through: the price moved more than your slippage, or the quote expired.",
      blockNumber: receipt.blockNumber,
      confirmedAt: new Date(),
    };
  } else {
    const ethReceived =
      q.side === "SELL" && qv.payIsNative ? await ethReceivedInBlock(getAddress(q.walletAddress), receipt) : null;
    const amounts = tradedAmounts(qv, { from: tx.from, to: tx.to, input: tx.input, value: tx.value }, receipt, ethReceived);
    if (!amounts.ok) {
      console.warn(`[swap] trade ${pending.id} succeeded on-chain but ${amounts.reason}`);
      update = { status: "FAILED", failureReason: "No tokens changed hands in this transaction.", blockNumber: receipt.blockNumber, confirmedAt: new Date() };
    } else {
      // Valued at the quote-time price, so the confirm's timing can't change it.
      const payPrice = q.payPriceUsd ?? (await payTokenPriceUsd(q.payTokenAddress));
      valueUsd = usdValue(amounts.payAmountRaw, pending.payTokenDecimals, payPrice);
      const tokenUnits = units(amounts.tokenAmountRaw, pending.tokenDecimals);
      const feeUsd = usdValue(BigInt(q.feeRaw), pending.payTokenDecimals, payPrice);
      // A trade whose on-chain amounts exceeded the quote (see tradedAmounts) earns no points.
      if (amounts.capped) console.warn(`[swap] trade ${pending.id}: on-chain amounts exceeded the quote; capped, no points`);
      if (valueUsd != null && !amounts.capped) {
        points = calculateSwapPoints(valueUsd);
        if (q.side === "SELL" && points > 0) {
          try {
            const sale = await saleProfit(userId, pending.id, q.tokenAddress, amounts.tokenAmountRaw, valueUsd);
            points += calculateProfitBonus(points, sale.realizedPnlUsd, sale.costOfSoldUsd);
          } catch (err) {
            console.error(`[swap] trade ${pending.id}: profit bonus skipped:`, describeError(err));
          }
        }
      }
      update = {
        status: "CONFIRMED",
        tokenAmountRaw: amounts.tokenAmountRaw.toString(),
        payAmountRaw: amounts.payAmountRaw.toString(),
        valueUsd,
        priceUsd: valueUsd != null && tokenUnits > 0 ? valueUsd / tokenUnits : null,
        feeUsd,
        pointsAwarded: points,
        blockNumber: receipt.blockNumber,
        confirmedAt: new Date(),
      };
    }
  }

  await prisma.$transaction(async (db) => {
    // Only the first confirm that sees the receipt moves PENDING -> final and
    // awards points, however many confirm calls run at once.
    const moved = await db.trade.updateMany({ where: { id: pending.id, status: "PENDING" }, data: update });
    if (moved.count !== 1 || update.status !== "CONFIRMED") return;
    if (points > 0) {
      await db.user.update({ where: { id: userId }, data: { points: { increment: points } } });
    }
    {
      // Swap history shown by the existing points page.
      await db.swapTransaction.create({
        data: {
          userId,
          amountUSD: valueUsd ?? 0,
          fromToken: q.side === "BUY" ? pending.payTokenSymbol : pending.tokenSymbol,
          toToken: q.side === "BUY" ? pending.tokenSymbol : pending.payTokenSymbol,
          fromAddress: q.side === "BUY" ? q.payTokenAddress : q.tokenAddress,
          toAddress: q.side === "BUY" ? q.tokenAddress : q.payTokenAddress,
          chain: "base",
          isBuy: q.side === "BUY",
          pointsAwarded: points,
          walletAddress: q.walletAddress,
          txHash,
        },
      });
    }
  });

  return respond(await prisma.trade.findUnique({ where: { id: pending.id } }), txHash);
}
