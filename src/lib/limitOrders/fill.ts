/**
 * Submit and reconcile one eligible limit order. The trader's wallet pays gas.
 * The current market-swap fee is included in the 0x quote.
 */
import { encodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { ALLOWANCE_HOLDER, swapFeeConfig } from "@/lib/trading/config";
import { baseClient, readBalances } from "@/lib/trading/chain";
import { zeroExQuote, type ZeroExResult } from "@/lib/trading/zeroex";
import { netTransfer } from "@/lib/trading/verify";
import { loadLimitSnapshot, type LimitQuoteSymbol } from "./eligibility";
import { impliedPrice, type LimitMode, type LimitSide } from "./math";
import { requiredMinOut, routeMeetsLimit } from "./fillRules";
import { sendWalletTransaction, walletCanFillOffline } from "./privySigner";

const OPEN = ["OPEN", "CHECKING", "PAUSED"] as const;

export async function fillsPaused(): Promise<string | null> {
  if (process.env.LIMIT_ORDERS_PAUSED === "true") return "Limit fills are paused.";
  const row = await prisma.limitOrderControl.findUnique({ where: { id: "global" } });
  return row?.paused ? row.reason || "Limit fills are paused." : null;
}

export async function tryFillLimitOrder(orderId: string): Promise<"filled" | "submitted" | "skipped"> {
  try {
    return await fillOnce(orderId);
  } catch {
    const order = await prisma.limitOrder.findUnique({ where: { id: orderId } });
    if (order && OPEN.includes(order.status as (typeof OPEN)[number])) {
      await note(order.id, "OPEN", "The fill check failed. The order stays open.");
    }
    return "skipped";
  }
}

async function fillOnce(orderId: string): Promise<"filled" | "submitted" | "skipped"> {
  const paused = await fillsPaused();
  if (paused) return "skipped";

  const order = await prisma.limitOrder.findUnique({ where: { id: orderId } });
  if (!order || !OPEN.includes(order.status as (typeof OPEN)[number])) return "skipped";

  const permission = await walletCanFillOffline(order.userId, order.walletAddress);
  if (!permission.ok) {
    await note(order.id, "PAUSED", permission.reason);
    return "skipped";
  }

  const side = (order.side === "SELL" ? "sell" : "buy") as LimitSide;
  const mode = (order.mode === "CAP" ? "cap" : "price") as LimitMode;
  const quote = order.quoteSymbol as LimitQuoteSymbol;
  const snapshot = await loadLimitSnapshot(order.tokenAddress, quote);
  const liveGuard =
    mode === "cap" && snapshot.circulatingSupply != null && snapshot.quoteUsd != null
      ? impliedPrice(Number(order.target), snapshot.circulatingSupply, snapshot.quoteUsd)
      : null;
  const quoteDecimals = quote === "USDC" ? 6 : 18;
  const need = requiredMinOut({
    side,
    inputRaw: BigInt(order.inputRaw),
    inputDecimals: side === "buy" ? quoteDecimals : order.tokenDecimals,
    outputDecimals: side === "buy" ? order.tokenDecimals : quoteDecimals,
    signedGuard: order.priceGuard,
    signedMinOut: BigInt(order.minOutRaw),
    liveGuard,
  });

  const sellToken = getAddress(side === "buy" ? order.quoteAddress : order.tokenAddress);
  const buyToken = getAddress(side === "buy" ? order.tokenAddress : order.quoteAddress);
  const taker = getAddress(order.walletAddress);
  const balances = await readBalances(taker, [sellToken]);
  const available = balances.tokens.get(sellToken.toLowerCase()) ?? BigInt(0);
  if (available < BigInt(order.inputRaw)) {
    await note(order.id, "PAUSED", "Not enough balance for this order.");
    return "skipped";
  }
  if (balances.native === BigInt(0)) {
    await note(order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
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

  if (quoted.balanceShortfall) {
    await note(order.id, "PAUSED", "Not enough balance for this order.");
    return "skipped";
  }

  if (quoted.allowanceShortfall) {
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

  if (quoted.totalNetworkFeeWei != null && balances.native < quoted.totalNetworkFeeWei) {
    await note(order.id, "PAUSED", "Add ETH on Base to pay the network fee.");
    return "skipped";
  }

  if (!quoted.transaction || !routeMeetsLimit(quoted.minBuyAmount, need.minOut)) {
    await note(order.id, "OPEN", "No route currently meets the signed limit after fees.");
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

  const claimed = await prisma.limitOrder.updateMany({
    where: { id: order.id, status: { in: [...OPEN] } },
    data: {
      status: "SUBMITTED",
      submittedAt: new Date(),
      fillFeeRaw: quoted.integratorFee?.amount.toString() ?? null,
      lastCheckNote: "Submitting the fill.",
    },
  });
  if (claimed.count !== 1) return "skipped";

  await prisma.limitOrderAttempt.create({
    data: {
      orderId: order.id,
      priceUsd: snapshot.priceUsd,
      circulatingMarketCap: snapshot.circulatingMarketCap,
      circulatingSupply: snapshot.circulatingSupply,
      quoteUsd: snapshot.quoteUsd,
      decision: `Submitting with minimum ${need.minOut.toString()} at guard ${need.guard}.`,
    },
  });

  let hash: Hex;
  try {
    hash = await sendWalletTransaction(permission.walletId, quoted.transaction);
  } catch {
    await prisma.limitOrder.updateMany({
      where: { id: order.id, status: "SUBMITTED", fillTxHash: null },
      data: { status: "OPEN", lastCheckNote: "The fill was not broadcast. The order stays open." },
    });
    return "skipped";
  }
  await prisma.limitOrder.update({
    where: { id: order.id },
    data: { status: "CONFIRMING", fillTxHash: hash, lastCheckNote: "Waiting for Base to confirm the fill." },
  });
  return (await reconcileLimitFill(order.id)) ? "filled" : "submitted";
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
  const receipt = await baseClient().getTransactionReceipt({ hash: order.fillTxHash as Hex }).catch(() => null);
  if (!receipt) return false;
  if (receipt.status !== "success") {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "OPEN", fillTxHash: null, lastCheckNote: "The fill reverted. The order is open again." },
    });
    return false;
  }

  const side = order.side === "SELL" ? "sell" : "buy";
  const wallet = order.walletAddress;
  const tokenNet = netTransfer(receipt.logs, order.tokenAddress, wallet);
  const quoteNet = netTransfer(receipt.logs, order.quoteAddress, wallet);
  const tokenRaw = side === "buy" ? tokenNet : -tokenNet;
  const quoteRaw = side === "buy" ? -quoteNet : quoteNet;
  if (tokenRaw <= BigInt(0) || quoteRaw <= BigInt(0)) {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "FAILED", statusReason: "The receipt did not show the expected token movement." },
    });
    return false;
  }
  const received = side === "buy" ? tokenRaw : quoteRaw;
  if (received < BigInt(order.minOutRaw)) {
    await prisma.limitOrder.update({
      where: { id: order.id },
      data: { status: "FAILED", statusReason: "The fill received less than the signed minimum." },
    });
    return false;
  }

  await prisma.limitOrder.update({
    where: { id: order.id },
    data: {
      status: "FILLED",
      filledAt: new Date(),
      fillTokenRaw: tokenRaw.toString(),
      fillQuoteRaw: quoteRaw.toString(),
      lastCheckNote: "Filled.",
      statusReason: null,
    },
  });
  return true;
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

async function note(id: string, status: "OPEN" | "PAUSED", text: string) {
  await prisma.limitOrder.update({
    where: { id },
    data: { status, statusReason: status === "PAUSED" ? text : null, lastCheckAt: new Date(), lastCheckNote: text },
  });
}
