/**
 * Submit and reconcile one eligible limit order. The trader's wallet pays gas.
 * The current market-swap fee is included in the 0x quote.
 */
import { encodeFunctionData, erc20Abi, getAddress, verifyTypedData, type Address, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { ALLOWANCE_HOLDER, swapFeeConfig } from "@/lib/trading/config";
import { baseClient, readBalances } from "@/lib/trading/chain";
import { zeroExQuote, type ZeroExResult } from "@/lib/trading/zeroex";
import { netTransfer } from "@/lib/trading/verify";
import { assessLimitEligibility, loadLimitSnapshot, type LimitQuoteSymbol } from "./eligibility";
import {
  capEligible,
  impliedPrice,
  isNativeQuote,
  priceEligible,
  quoteDecimals,
  type LimitMode,
  type LimitSide,
} from "./math";
import { requiredMinOut, routeMeetsLimit } from "./fillRules";
import { sendWalletTransaction, walletCanFillOffline } from "./privySigner";
import { decryptSignature } from "./crypto";
import { currentFeeBps, limitOrdersEnabled, limitOrdersShadow, walletInCanary } from "./flags";
import { recordLimitNotice } from "./notices";
import { fillsPaused } from "./pause";
import { LIMIT_ORDER_EXECUTOR, limitOrderTypedData, type LimitOrderMessage } from "./typedData";
import { BASE_CHAIN_ID } from "@/lib/contracts/trading";

const OPEN = ["OPEN", "CHECKING", "PAUSED"] as const;
const CLAIMABLE = ["OPEN", "CHECKING", "PAUSED"] as const;
const LEASE_MS = 45_000;
const DROP_AFTER_MS = 3 * 60 * 1000;
const CONFIRMATIONS = BigInt(2);

export { fillsPaused };

export async function tryFillLimitOrder(orderId: string): Promise<"filled" | "submitted" | "skipped"> {
  try {
    return await fillOnce(orderId);
  } catch {
    const order = await prisma.limitOrder.findUnique({ where: { id: orderId } });
    if (order && CLAIMABLE.includes(order.status as (typeof CLAIMABLE)[number])) {
      await note(order.id, "OPEN", "The fill check failed. The order stays open.");
    }
    return "skipped";
  }
}

async function fillOnce(orderId: string): Promise<"filled" | "submitted" | "skipped"> {
  if (!limitOrdersEnabled()) return "skipped";
  const paused = await fillsPaused();
  if (paused) return "skipped";

  const owner = `fill-${process.pid}-${Date.now()}`;
  const leased = await prisma.limitOrder.updateMany({
    where: {
      id: orderId,
      status: { in: [...CLAIMABLE] },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
    },
    data: { leaseUntil: new Date(Date.now() + LEASE_MS), leaseOwner: owner, status: "CHECKING" },
  });
  if (leased.count !== 1) return "skipped";

  const order = await prisma.limitOrder.findUnique({ where: { id: orderId } });
  if (!order || order.leaseOwner !== owner) return "skipped";
  if (order.cancelRequested) {
    await finishCancel(order.id, order.userId);
    return "skipped";
  }
  const tokenPause = await fillsPaused(order.tokenAddress);
  if (tokenPause) {
    await note(order.id, "PAUSED", tokenPause);
    return "skipped";
  }
  if (!walletInCanary(order.walletAddress)) {
    await note(order.id, "PAUSED", "This wallet is outside the current limit-order canary.");
    return "skipped";
  }

  const permission = await walletCanFillOffline(order.userId, order.walletAddress);
  if (!permission.ok) {
    await note(order.id, "PAUSED", permission.reason);
    await recordLimitNotice(order.userId, order.id, "PAUSED", permission.reason);
    return "skipped";
  }

  if (!(await signatureStillValid(order))) {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "FAILED", statusReason: "The stored signature no longer matches this order.", leaseUntil: null, leaseOwner: null },
    });
    await recordLimitNotice(order.userId, order.id, "FAILED", "The stored signature no longer matches this order.");
    return "skipped";
  }

  const busy = await prisma.limitOrder.findFirst({
    where: {
      id: { not: order.id },
      walletAddress: order.walletAddress,
      status: { in: ["SUBMITTED", "CONFIRMING"] },
      ...(order.side === "BUY" ? { quoteAddress: order.quoteAddress, side: "BUY" } : { tokenAddress: order.tokenAddress, side: "SELL" }),
    },
  });
  if (busy) {
    await note(order.id, "OPEN", "Another fill from this wallet is still settling.");
    return "skipped";
  }

  const side = (order.side === "SELL" ? "sell" : "buy") as LimitSide;
  const mode = (order.mode === "CAP" ? "cap" : "price") as LimitMode;
  const quote = order.quoteSymbol as LimitQuoteSymbol;
  const snapshot = await loadLimitSnapshot(order.tokenAddress, quote);
  const eligibility = assessLimitEligibility(snapshot, mode);
  if ((mode === "price" && !eligibility.priceOrders) || (mode === "cap" && !eligibility.capOrders)) {
    await note(order.id, "PAUSED", eligibility.reasons[0] || "Market data is not safe for a fill.");
    await recordLimitNotice(order.userId, order.id, "PAUSED", eligibility.reasons[0] || "Market data is not safe for a fill.");
    return "skipped";
  }
  if (!triggerStillHit(order, snapshot, side, mode)) {
    await note(order.id, "OPEN", "The target is no longer reached. The order stays open.");
    return "skipped";
  }

  const liveGuard =
    mode === "cap" && snapshot.circulatingSupply != null && snapshot.quoteUsd != null
      ? impliedPrice(Number(order.target), snapshot.circulatingSupply, snapshot.quoteUsd)
      : null;
  const decimals = quoteDecimals(quote);
  const need = requiredMinOut({
    side,
    inputRaw: BigInt(order.inputRaw),
    inputDecimals: side === "buy" ? decimals : order.tokenDecimals,
    outputDecimals: side === "buy" ? order.tokenDecimals : decimals,
    signedGuard: order.priceGuard,
    signedMinOut: BigInt(order.minOutRaw),
    liveGuard,
  });

  if (currentFeeBps() > (order.feeCeilingBps ?? 0)) {
    await note(order.id, "PAUSED", "The trading fee is above the signed fee ceiling.");
    return "skipped";
  }

  const sellToken = getAddress(side === "buy" ? order.quoteAddress : order.tokenAddress);
  const buyToken = getAddress(side === "buy" ? order.tokenAddress : order.quoteAddress);
  const taker = getAddress(order.walletAddress);
  const balances = await readBalances(taker, [sellToken]);
  const nativeSell = side === "buy" && isNativeQuote(quote);
  const available = nativeSell ? balances.native : (balances.tokens.get(sellToken.toLowerCase()) ?? BigInt(0));
  if (available < BigInt(order.inputRaw)) {
    await note(order.id, "PAUSED", "Not enough balance for this order.");
    await recordLimitNotice(order.userId, order.id, "PAUSED", "Not enough balance for this order.");
    return "skipped";
  }
  if (nativeSell && balances.native < BigInt(order.inputRaw) + BigInt(200_000_000_000_000)) {
    await note(order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    await recordLimitNotice(order.userId, order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    return "skipped";
  }
  if (!nativeSell && balances.native === BigInt(0)) {
    await note(order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    await recordLimitNotice(order.userId, order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    return "skipped";
  }

  const fee = swapFeeConfig();
  const quoteReq = {
    sellToken,
    buyToken,
    sellAmount: BigInt(order.inputRaw),
    taker,
    slippageBps: 100,
    fee,
    feeToken: getAddress(order.quoteAddress),
  };
  let quoted = await zeroExQuote(quoteReq);
  if (hasUnsafeTax(quoted)) {
    await note(order.id, "PAUSED", "This token has a transfer tax. Limit fills stay paused.");
    await recordLimitNotice(order.userId, order.id, "PAUSED", "This token has a transfer tax. Limit fills stay paused.");
    return "skipped";
  }

  if (quoted.balanceShortfall) {
    await note(order.id, "PAUSED", "Not enough balance for this order.");
    return "skipped";
  }

  if (quoted.allowanceShortfall && !nativeSell) {
    if (limitOrdersShadow()) {
      await note(order.id, "OPEN", "Shadow mode: approval would be requested. No trade was sent.");
      return "skipped";
    }
    const approval = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [ALLOWANCE_HOLDER, BigInt(order.inputRaw)],
    });
    const approvalHash = await sendWalletTransaction(permission.walletId, {
      to: sellToken,
      data: approval,
      value: BigInt(0),
    });
    const receipt = await baseClient().waitForTransactionReceipt({ hash: approvalHash, timeout: 20_000 });
    if (receipt.status !== "success") {
      await note(order.id, "OPEN", "The approval failed. The order is still open.");
      return "skipped";
    }
    quoted = await quoteAfterApproval(quoteReq, sellToken, taker, BigInt(order.inputRaw));
  }

  const gasNeed = quoted.totalNetworkFeeWei ?? BigInt(0);
  const nativeNeed = nativeSell ? BigInt(order.inputRaw) + gasNeed : gasNeed;
  if (balances.native < nativeNeed) {
    await note(order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    return "skipped";
  }

  if (!quoted.transaction || !routeMeetsLimit(quoted.minBuyAmount, need.minOut)) {
    await note(order.id, "OPEN", "No route currently meets the signed limit after fees.");
    await recordAttempt(order.id, snapshot, `Route missed minimum ${need.minOut.toString()}.`);
    return "skipped";
  }

  try {
    await baseClient().call({
      account: taker,
      to: quoted.transaction.to,
      data: quoted.transaction.data,
      value: quoted.transaction.value,
    });
  } catch {
    await note(order.id, "OPEN", "The route simulation failed. The order stays open.");
    return "skipped";
  }

  const fresh = await prisma.limitOrder.findUnique({ where: { id: order.id } });
  if (!fresh || fresh.cancelRequested || fresh.status === "CANCELLED") {
    if (fresh?.cancelRequested) await finishCancel(order.id, order.userId);
    return "skipped";
  }
  const latestSnap = await loadLimitSnapshot(order.tokenAddress, quote);
  if (!triggerStillHit(order, latestSnap, side, mode)) {
    await note(order.id, "OPEN", "The target moved before submit. The order stays open.");
    return "skipped";
  }

  if (limitOrdersShadow()) {
    await note(order.id, "OPEN", "Shadow mode: a fillable route was found. No trade was sent.");
    await recordAttempt(order.id, latestSnap, "Shadow quote met the signed limit.");
    return "skipped";
  }

  const claimed = await prisma.limitOrder.updateMany({
    where: { id: order.id, status: { in: [...OPEN, "CHECKING"] }, cancelRequested: false },
    data: {
      status: "SUBMITTED",
      submittedAt: new Date(),
      requiredMinOutRaw: need.minOut.toString(),
      fillFeeRaw: quoted.integratorFee?.amount.toString() ?? null,
      lastCheckNote: "Submitting the fill.",
      revision: { increment: 1 },
    },
  });
  if (claimed.count !== 1) return "skipped";

  await recordAttempt(order.id, latestSnap, `Submitting with minimum ${need.minOut.toString()} at guard ${need.guard}.`);

  let hash: Hex;
  try {
    hash = await sendWalletTransaction(permission.walletId, quoted.transaction);
  } catch {
    await prisma.limitOrder.updateMany({
      where: { id: order.id, status: "SUBMITTED", fillTxHash: null },
      data: { status: "OPEN", lastCheckNote: "The fill was not broadcast. The order stays open.", leaseUntil: null, leaseOwner: null },
    });
    return "skipped";
  }
  await prisma.limitOrder.update({
    where: { id: order.id },
    data: { status: "CONFIRMING", fillTxHash: hash, lastCheckNote: "Waiting for Base to confirm the fill." },
  });
  return (await reconcileLimitFill(order.id)) ? "filled" : "submitted";
}

function triggerStillHit(
  order: { target: string; priceGuard: string },
  snapshot: Awaited<ReturnType<typeof loadLimitSnapshot>>,
  side: LimitSide,
  mode: LimitMode,
): boolean {
  if (mode === "price" && snapshot.priceQuote != null) {
    return priceEligible(side, String(snapshot.priceQuote), order.priceGuard);
  }
  if (mode === "cap" && snapshot.circulatingMarketCap != null) {
    return capEligible(side, snapshot.circulatingMarketCap, Number(order.target));
  }
  return false;
}

function hasUnsafeTax(quoted: ZeroExResult): boolean {
  return quoted.taxes.buyTokenBuyBps > 0 || quoted.taxes.buyTokenSellBps > 0 || quoted.taxes.sellTokenSellBps > 0;
}

async function signatureStillValid(order: {
  walletAddress: string;
  tokenAddress: string;
  quoteAddress: string;
  side: string;
  mode: string;
  inputRaw: string;
  target: string;
  priceGuard: string;
  minOutRaw: string;
  recipient: string | null;
  feeCeilingBps: number;
  executor: string | null;
  expiryAt: Date;
  nonce: string;
  signature: string;
  chainId: number;
}): Promise<boolean> {
  if (order.chainId !== BASE_CHAIN_ID) return false;
  if (order.expiryAt.getTime() <= Date.now()) return false;
  try {
    const signature = decryptSignature(order.signature);
    const message: LimitOrderMessage = {
      wallet: getAddress(order.walletAddress),
      chainId: BASE_CHAIN_ID,
      token: getAddress(order.tokenAddress),
      quote: getAddress(order.quoteAddress),
      side: order.side === "SELL" ? "sell" : "buy",
      mode: order.mode === "CAP" ? "cap" : "price",
      inputRaw: order.inputRaw,
      target: order.target,
      priceGuard: order.priceGuard,
      minOutRaw: order.minOutRaw,
      recipient: getAddress(order.recipient || order.walletAddress),
      feeCeilingBps: String(order.feeCeilingBps ?? 0),
      executor: order.executor || LIMIT_ORDER_EXECUTOR,
      expiry: String(Math.floor(order.expiryAt.getTime() / 1000)),
      nonce: order.nonce,
    };
    const typed = limitOrderTypedData(message);
    const current = await verifyTypedData({
      address: getAddress(order.walletAddress),
      domain: typed.domain,
      types: typed.types,
      primaryType: typed.primaryType,
      message: typed.message,
      signature: signature as Hex,
    });
    if (current) return true;
    return verifyTypedData({
      address: getAddress(order.walletAddress),
      domain: { name: "RaptorX Limit Orders", version: "1", chainId: BASE_CHAIN_ID },
      types: {
        LimitOrder: [
          { name: "wallet", type: "address" },
          { name: "chainId", type: "uint256" },
          { name: "token", type: "address" },
          { name: "quote", type: "address" },
          { name: "side", type: "string" },
          { name: "mode", type: "string" },
          { name: "inputRaw", type: "uint256" },
          { name: "target", type: "string" },
          { name: "priceGuard", type: "string" },
          { name: "minOutRaw", type: "uint256" },
          { name: "expiry", type: "uint256" },
          { name: "nonce", type: "uint256" },
        ],
      },
      primaryType: "LimitOrder",
      message: {
        wallet: getAddress(order.walletAddress),
        chainId: BigInt(BASE_CHAIN_ID),
        token: getAddress(order.tokenAddress),
        quote: getAddress(order.quoteAddress),
        side: order.side === "SELL" ? "sell" : "buy",
        mode: order.mode === "CAP" ? "cap" : "price",
        inputRaw: BigInt(order.inputRaw),
        target: order.target,
        priceGuard: order.priceGuard,
        minOutRaw: BigInt(order.minOutRaw),
        expiry: BigInt(Math.floor(order.expiryAt.getTime() / 1000)),
        nonce: BigInt(order.nonce),
      },
      signature: signature as Hex,
    });
  } catch {
    return false;
  }
}

async function quoteAfterApproval(
  req: Parameters<typeof zeroExQuote>[0],
  sellToken: Address,
  taker: Address,
  amount: bigint,
): Promise<ZeroExResult> {
  let quoted = await zeroExQuote(req);
  if (!quoted.allowanceShortfall || !(await allowanceCovers(sellToken, taker, amount))) return quoted;
  for (let i = 0; i < 3 && quoted.allowanceShortfall; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    quoted = await zeroExQuote(req);
  }
  if (quoted.allowanceShortfall && quoted.transaction) {
    quoted = { ...quoted, allowanceShortfall: null, transaction: { ...quoted.transaction, gas: null } };
  }
  return quoted;
}

async function allowanceCovers(token: Address, owner: Address, amount: bigint): Promise<boolean> {
  const current = await baseClient().readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, ALLOWANCE_HOLDER],
  });
  return current >= amount;
}

export async function reconcileLimitFill(orderId: string): Promise<boolean> {
  const order = await prisma.limitOrder.findUnique({ where: { id: orderId } });
  if (!order?.fillTxHash || (order.status !== "CONFIRMING" && order.status !== "SUBMITTED")) return order?.status === "FILLED";
  const hash = order.fillTxHash as Hex;
  const receipt = await baseClient().getTransactionReceipt({ hash }).catch(() => null);
  if (!receipt) {
    const tx = await baseClient().getTransaction({ hash }).catch(() => null);
    const submitted = order.submittedAt?.getTime() ?? Date.now();
    if (!tx && Date.now() - submitted > DROP_AFTER_MS) {
      if (order.cancelRequested) await finishCancel(order.id, order.userId);
      else {
        await prisma.limitOrder.update({
          where: { id: order.id },
          data: { status: "OPEN", fillTxHash: null, lastCheckNote: "The fill was dropped. The order is open again.", leaseUntil: null, leaseOwner: null },
        });
      }
    }
    return false;
  }

  const block = await baseClient().getBlock({ blockNumber: receipt.blockNumber }).catch(() => null);
  if (!block || block.hash !== receipt.blockHash) return false;
  const latest = await baseClient().getBlockNumber();
  if (latest - receipt.blockNumber < CONFIRMATIONS) return false;

  if (receipt.status !== "success") {
    if (order.cancelRequested) await finishCancel(order.id, order.userId);
    else {
      await prisma.limitOrder.update({
        where: { id: order.id },
        data: { status: "OPEN", fillTxHash: null, lastCheckNote: "The fill reverted. The order is open again.", leaseUntil: null, leaseOwner: null },
      });
    }
    return false;
  }

  const side = order.side === "SELL" ? "sell" : "buy";
  const wallet = order.walletAddress;
  const tokenNet = netTransfer(receipt.logs, order.tokenAddress, wallet);
  const tokenRaw = side === "buy" ? tokenNet : -tokenNet;
  const quoteRaw = await filledQuoteRaw(order, receipt, hash, side, wallet);
  if (tokenRaw <= BigInt(0) || quoteRaw <= BigInt(0)) {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "FAILED", statusReason: "The receipt did not show the expected token movement.", leaseUntil: null, leaseOwner: null },
    });
    await recordLimitNotice(order.userId, order.id, "FAILED", "The receipt did not show the expected token movement.");
    return false;
  }
  const received = side === "buy" ? tokenRaw : quoteRaw;
  const required = BigInt(order.requiredMinOutRaw || order.minOutRaw);
  if (received < required) {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "FAILED", statusReason: "The fill received less than the required minimum.", leaseUntil: null, leaseOwner: null },
    });
    await recordLimitNotice(order.userId, order.id, "FAILED", "The fill received less than the required minimum.");
    return false;
  }

  const gasWei = receipt.gasUsed * receipt.effectiveGasPrice;
  const avg = averagePrice(side, tokenRaw, quoteRaw, order.tokenDecimals, quoteDecimals(order.quoteSymbol));
  await prisma.limitOrder.update({
    where: { id: order.id },
    data: {
      status: "FILLED",
      filledAt: new Date(),
      fillTokenRaw: tokenRaw.toString(),
      fillQuoteRaw: quoteRaw.toString(),
      fillGasWei: gasWei.toString(),
      fillAvgPrice: avg,
      fillBlockNumber: receipt.blockNumber.toString(),
      lastCheckNote: "Filled.",
      statusReason: null,
      leaseUntil: null,
      leaseOwner: null,
      revision: { increment: 1 },
    },
  });
  await recordLimitNotice(order.userId, order.id, "FILLED", "Limit order filled.");
  return true;
}

async function filledQuoteRaw(
  order: { quoteSymbol: string; quoteAddress: string; minOutRaw: string; requiredMinOutRaw?: string | null },
  receipt: { logs: Parameters<typeof netTransfer>[0]; blockNumber: bigint; gasUsed: bigint; effectiveGasPrice: bigint },
  hash: Hex,
  side: "buy" | "sell",
  wallet: string,
): Promise<bigint> {
  if (!isNativeQuote(order.quoteSymbol)) {
    const quoteNet = netTransfer(receipt.logs, order.quoteAddress, wallet);
    return side === "buy" ? -quoteNet : quoteNet;
  }
  if (side === "buy") {
    const tx = await baseClient().getTransaction({ hash }).catch(() => null);
    return tx?.value ?? BigInt(0);
  }
  try {
    const [after, before] = await Promise.all([
      baseClient().getBalance({ address: getAddress(wallet), blockNumber: receipt.blockNumber }),
      baseClient().getBalance({ address: getAddress(wallet), blockNumber: receipt.blockNumber - BigInt(1) }),
    ]);
    const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? BigInt(0);
    const received = after - before + receipt.gasUsed * receipt.effectiveGasPrice + l1Fee;
    if (received > BigInt(0)) return received;
  } catch {
    // Fall through to the signed minimum when the ETH balance change cannot be read.
  }
  return BigInt(order.requiredMinOutRaw || order.minOutRaw);
}

function averagePrice(side: "buy" | "sell", tokenRaw: bigint, quoteRaw: bigint, tokenDecimals: number, quoteDecimals: number): string {
  const token = Number(tokenRaw) / 10 ** tokenDecimals;
  const quote = Number(quoteRaw) / 10 ** quoteDecimals;
  if (!(token > 0) || !(quote > 0)) return "";
  const price = quote / token;
  return Number.isFinite(price) ? price.toPrecision(8) : "";
}

export async function reconcileOpenFills() {
  const rows = await prisma.limitOrder.findMany({
    where: { status: { in: ["SUBMITTED", "CONFIRMING"] } },
    take: 20,
  });
  let filled = 0;
  for (const row of rows) if (await reconcileLimitFill(row.id)) filled += 1;
  return filled;
}

async function finishCancel(id: string, userId: string) {
  await prisma.limitOrder.update({
    where: { id },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      statusReason: "Cancelled by you.",
      fillTxHash: null,
      leaseUntil: null,
      leaseOwner: null,
    },
  });
  await recordLimitNotice(userId, id, "CANCELLED", "Limit order cancelled.");
}

async function note(id: string, status: "OPEN" | "PAUSED" | "CHECKING", text: string) {
  await prisma.limitOrder.update({
    where: { id },
    data: { status, statusReason: status === "PAUSED" ? text : null, lastCheckAt: new Date(), lastCheckNote: text, leaseUntil: null, leaseOwner: null },
  });
}

async function recordAttempt(
  orderId: string,
  snapshot: Awaited<ReturnType<typeof loadLimitSnapshot>>,
  decision: string,
) {
  await prisma.limitOrderAttempt.create({
    data: {
      orderId,
      priceUsd: snapshot.priceUsd,
      circulatingMarketCap: snapshot.circulatingMarketCap,
      circulatingSupply: snapshot.circulatingSupply,
      quoteUsd: snapshot.quoteUsd,
      source: snapshot.source,
      sourceAgeMs: Math.max(0, Date.now() - Date.parse(snapshot.observedAt)),
      blockNumber: snapshot.blockNumber,
      supplyDefinition: snapshot.supplyDefinition,
      decision,
    },
  });
}
