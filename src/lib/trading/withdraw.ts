/**
 * Withdrawals: prepares the exact transaction for the user to sign, then
 * records it once that transaction is on Base. The server holds no keys and
 * moves nothing; only the user's own wallet can.
 */
import { randomUUID } from "node:crypto";
import {
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  decodeFunctionResult,
  erc20Abi,
  getAddress,
  keccak256,
  parseAbi,
  type Hex,
} from "viem";
import type { Prisma, Withdrawal as WithdrawalRow } from "@prisma/client";
import {
  BASE_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  explorerTxUrl,
  findPayToken,
  type Address,
  type TokenInfo,
} from "@/lib/contracts/trading";
import {
  withdrawCall,
  type WithdrawConfirmResponse,
  type WithdrawOptions,
  type WithdrawQuote,
  type WithdrawRequest,
  type Withdrawal,
  type WithdrawalsPage,
} from "@/lib/contracts/withdraw";
import { prisma } from "@/lib/prisma";
import { ApiError, describeError } from "@/lib/http/apiError";
import { roundPrice, roundUsd, tokenAmount } from "@/lib/pnl/present";
import { baseClient, isNative, readBalances } from "./chain";
import { units, usdValue } from "./format";
import { getMarkets, getTokenInfo, payTokenPriceUsd } from "./market";
import { matchTransaction, netTransfer } from "./verify";
import {
  isContractCode,
  lookalikeOf,
  maxSendable,
  networkFee,
  recipientProblem,
  withdrawWarnings,
  type NetworkFee,
} from "./withdrawRules";

const QUOTE_SECONDS = 120;
/** A withdrawal can be confirmed for this long after it was prepared. */
export const WITHDRAW_CONFIRM_WINDOW_MS = 24 * 3_600_000;

const invalid = (field: string, message: string) => new ApiError(400, "VALIDATION_FAILED", message, { [field]: message });
const rpcDown = (what: string, err: unknown) => {
  console.error(`[withdraw] ${what} failed:`, describeError(err));
  return new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
};

/* -------------------------------------------------------------------- reads */

/** Base's fee oracle: the cost of posting a transaction of this size to Ethereum. */
const GAS_ORACLE: Address = "0x420000000000000000000000000000000000000F";
const gasOracleAbi = parseAbi(["function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)"]);
const ETH_SEND_GAS = BigInt(21_000);
const TOKEN_SEND_GAS = BigInt(65_000);

async function feeFor(gas: bigint, txBytes: number): Promise<NetworkFee> {
  const c = baseClient();
  const [block, priority, l1Fee] = await Promise.all([
    c.getBlock({ blockTag: "latest" }),
    c.estimateMaxPriorityFeePerGas().catch(() => BigInt(1_000_000)),
    c.readContract({ address: GAS_ORACLE, abi: gasOracleAbi, functionName: "getL1FeeUpperBound", args: [BigInt(txBytes)] }),
  ]);
  return networkFee({ gas, baseFeePerGas: block.baseFeePerGas ?? BigInt(0), priorityFeePerGas: priority, l1Fee });
}

async function tokenOrThrow(address: Address): Promise<TokenInfo> {
  let token: TokenInfo | null;
  try {
    token = await getTokenInfo(address);
  } catch (err) {
    throw rpcDown("token lookup", err);
  }
  if (!token) throw invalid("token", "Not a token on Base");
  return token;
}

async function priceOf(token: string): Promise<number | null> {
  const price = await payTokenPriceUsd(token);
  return price ?? (await getMarkets([token])).get(token.toLowerCase())?.priceUsd ?? null;
}

const feeView = (wei: bigint, ethPrice: number | null) => ({
  wei: wei.toString(),
  usd: ethPrice == null ? null : roundUsd(units(wei, 18) * ethPrice),
});

async function balancesOf(wallet: Address, token: Address): Promise<{ eth: bigint; held: bigint }> {
  let bal;
  try {
    bal = await readBalances(wallet, [token]);
  } catch (err) {
    throw rpcDown("balance read", err);
  }
  if (isNative(token)) return { eth: bal.native, held: bal.native };
  const held = bal.tokens.get(token.toLowerCase());
  if (held === undefined) throw rpcDown("token balance read", "no answer");
  return { eth: bal.native, held };
}

/* ------------------------------------------------------------------ options */

export async function withdrawOptions(wallet: Address, tokenAddress: Address): Promise<WithdrawOptions> {
  const token = await tokenOrThrow(tokenAddress);
  const isEth = isNative(token.address);
  const [bal, price, ethPrice, fee] = await Promise.all([
    balancesOf(wallet, token.address),
    priceOf(token.address),
    payTokenPriceUsd(NATIVE_ETH_ADDRESS),
    feeFor(isEth ? ETH_SEND_GAS : TOKEN_SEND_GAS, 200).catch((err) => {
      throw rpcDown("fee read", err);
    }),
  ]);
  return {
    chainId: BASE_CHAIN_ID,
    from: getAddress(wallet),
    token,
    available: tokenAmount(bal.held, token.decimals),
    max: tokenAmount(maxSendable(bal.held, isEth, fee.reserveWei), token.decimals),
    priceUsd: price == null ? null : roundPrice(price),
    networkFee: feeView(fee.estimateWei, ethPrice),
    canPayNetworkFee: bal.eth >= fee.reserveWei,
  };
}

/* ------------------------------------------------------------------ prepare */

/** What the recipient address is on Base. */
async function inspectRecipient(to: Address): Promise<{ isContract: boolean; unused: boolean }> {
  const c = baseClient();
  const [code, nonce, balance] = await Promise.all([
    c.getCode({ address: to }),
    c.getTransactionCount({ address: to }),
    c.getBalance({ address: to }),
  ]);
  const hasCode = !!code && code !== "0x";
  return { isContract: isContractCode(code), unused: !hasCode && nonce === 0 && balance === BigInt(0) };
}

/**
 * Gas for the transaction, after checking on Base that it would succeed
 * (including tokens that answer "false" instead of failing).
 */
async function simulate(from: Address, call: { to: Address; data: Hex; value: bigint }, isEth: boolean): Promise<bigint> {
  const c = baseClient();
  const tx = { account: from, to: call.to, data: call.data, value: call.value };
  const rejected = () =>
    isEth
      ? invalid("to", "This address can't receive ETH.")
      : invalid("token", "This token can't be sent to this address right now.");
  try {
    const [gas, result] = await Promise.all([c.estimateGas(tx), isEth ? null : c.call(tx)]);
    if (result?.data && result.data !== "0x") {
      const ok = decodeFunctionResult({ abi: erc20Abi, functionName: "transfer", data: result.data });
      if (!ok) throw rejected();
    }
    // A contract may use a little more gas when it's mined than when estimated.
    return isEth && gas === ETH_SEND_GAS ? gas : (gas * BigInt(13)) / BigInt(10);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (isReverted(err)) throw rejected();
    throw rpcDown("simulation", err);
  }
}

/** True when the call itself failed on Base, not the connection to it. */
function isReverted(err: unknown): boolean {
  for (let e = err as { name?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (/ExecutionReverted|CallExecution.*Reverted|RawContractError|ContractFunctionRevert|InsufficientFunds|AbiDecoding|PositionOutOfBounds/.test(String(e.name))) return true;
  }
  const text = describeError(err);
  return /revert|out of gas|gas required exceeds|insufficient funds|invalid opcode/i.test(text);
}

export async function prepareWithdrawal(userId: string, wallet: Address, input: WithdrawRequest): Promise<WithdrawQuote> {
  const tokenAddress = input.token as Address;
  const typed = input.to as Address;
  const problem = recipientProblem({ to: typed, from: wallet, token: tokenAddress });
  if (problem) throw invalid("to", problem);
  const to = getAddress(typed.toLowerCase());

  const token = await tokenOrThrow(tokenAddress);
  const isEth = isNative(token.address);
  const [bal, recipient, sentBefore, wallets] = await Promise.all([
    balancesOf(wallet, token.address),
    inspectRecipient(to).catch((err) => {
      throw rpcDown("recipient lookup", err);
    }),
    prisma.withdrawal.findMany({
      where: { userId, status: "CONFIRMED" },
      distinct: ["toAddress"],
      orderBy: { createdAt: "desc" },
      select: { toAddress: true },
      take: 200,
    }),
    prisma.wallet.findMany({ where: { userId }, select: { address: true } }),
  ]);
  if (bal.held === BigInt(0)) throw invalid("amount", `This wallet has no ${token.symbol}.`);

  // "max" ETH needs the fee, which needs the gas, which needs an amount. The gas
  // of a plain ETH send doesn't depend on the amount, so 1 wei measures it.
  const build = (amount: bigint) => {
    const call = withdrawCall(token.address, to, amount.toString());
    return { to: getAddress(call.to), data: call.data as Hex, value: BigInt(call.value) };
  };
  const asked = input.amount === "max" ? null : BigInt(input.amount);
  if (asked != null && asked > bal.held) {
    throw invalid("amount", `You have ${tokenAmount(bal.held, token.decimals).amount} ${token.symbol}.`);
  }
  const probe = isEth ? BigInt(1) : (asked ?? bal.held);
  const gas = await simulate(wallet, build(probe), isEth);
  const fee = await feeFor(gas, isEth ? 120 : 200).catch((err) => {
    throw rpcDown("fee read", err);
  });

  const max = maxSendable(bal.held, isEth, fee.reserveWei);
  const amount = asked ?? max;
  const needEth = `About ${tokenAmount(fee.reserveWei, 18).amount} ETH is needed for the network fee.`;
  if (isEth ? max === BigInt(0) : bal.eth < fee.reserveWei) throw invalid("amount", `Not enough ETH. ${needEth}`);
  if (amount > max) {
    throw invalid("amount", `The most you can send is ${tokenAmount(max, token.decimals).amount} ${token.symbol}. ${needEth}`);
  }

  const call = build(amount);
  const known = [...wallets.map((w) => w.address), ...sentBefore.map((w) => w.toAddress)];
  const [price, ethPrice] = await Promise.all([priceOf(token.address), payTokenPriceUsd(NATIVE_ETH_ADDRESS)]);
  const id = `wd_${randomUUID()}`;
  await prisma.withdrawal.create({
    data: {
      id,
      userId,
      walletAddress: wallet.toLowerCase(),
      toAddress: to.toLowerCase(),
      tokenAddress: token.address.toLowerCase(),
      tokenSymbol: token.symbol,
      tokenName: token.name,
      tokenDecimals: token.decimals,
      amountRaw: amount.toString(),
      priceUsd: price,
      txTo: call.to.toLowerCase(),
      txDataHash: keccak256(call.data),
      txValue: call.value.toString(),
    },
  });

  const value = usdValue(amount, token.decimals, price);
  return {
    withdrawalId: id,
    chainId: BASE_CHAIN_ID,
    from: getAddress(wallet),
    to,
    token,
    amount: tokenAmount(amount, token.decimals),
    valueUsd: value == null ? null : roundUsd(value),
    networkFee: feeView(fee.estimateWei, ethPrice),
    firstTime: !known.includes(to.toLowerCase()),
    warnings: withdrawWarnings({ ...recipient, lookalike: lookalikeOf(to, known) }),
    expiresInSeconds: QUOTE_SECONDS,
    transaction: {
      chainId: BASE_CHAIN_ID,
      to: call.to,
      data: call.data,
      value: call.value.toString(),
      gas: gas.toString(),
      maxFeePerGas: fee.maxFeePerGas.toString(),
      maxPriorityFeePerGas: fee.maxPriorityFeePerGas.toString(),
    },
  };
}

/* ------------------------------------------------------------------ confirm */

export function presentWithdrawal(w: WithdrawalRow, logoUrl: string | null): Withdrawal {
  const token: TokenInfo = {
    address: getAddress(w.tokenAddress),
    symbol: w.tokenSymbol,
    name: w.tokenName,
    decimals: w.tokenDecimals,
    logoUrl,
  };
  const value = usdValue(BigInt(w.amountRaw), w.tokenDecimals, w.priceUsd);
  const txHash = (w.txHash ?? "0x") as Hex;
  return {
    id: w.id,
    status: w.status === "CONFIRMED" ? "confirmed" : w.status === "FAILED" ? "failed" : "pending",
    from: getAddress(w.walletAddress),
    to: getAddress(w.toAddress),
    token,
    amount: tokenAmount(BigInt(w.amountRaw), w.tokenDecimals),
    received: w.receivedRaw == null ? null : tokenAmount(BigInt(w.receivedRaw), w.tokenDecimals),
    valueUsd: value == null ? null : roundUsd(value),
    networkFeeWei: w.networkFeeWei,
    failureReason: w.failureReason,
    txHash,
    explorerUrl: explorerTxUrl(txHash),
    createdAt: w.createdAt.toISOString(),
    confirmedAt: w.confirmedAt?.toISOString() ?? null,
  };
}

async function logos(tokens: readonly string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  // ETH and USDC have fixed logos.
  const others = tokens.filter((t) => !findPayToken(t));
  const markets = others.length ? await getMarkets(others) : new Map();
  for (const t of tokens) out.set(t, findPayToken(t)?.logoUrl ?? markets.get(t)?.logoUrl ?? null);
  return out;
}

async function respond(w: WithdrawalRow, txHash: string): Promise<WithdrawConfirmResponse> {
  if (!w.txHash) return { status: "pending", withdrawal: null, failureReason: null, explorerUrl: explorerTxUrl(txHash) };
  const logo = (await logos([w.tokenAddress])).get(w.tokenAddress) ?? null;
  const withdrawal = presentWithdrawal(w, logo);
  return { status: withdrawal.status, withdrawal, failureReason: w.failureReason, explorerUrl: explorerTxUrl(txHash) };
}

export interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Records a sent withdrawal, reading everything from Base. Safe to repeat and
 * to run at the same time as another confirm: each step moves the row once.
 */
export async function confirmWithdrawal(
  userId: string,
  id: string,
  txHash: Hex,
  meta: RequestMeta | null = null,
): Promise<WithdrawConfirmResponse> {
  const load = () => prisma.withdrawal.findFirst({ where: { id, userId } });
  const w = await load();
  if (!w) throw new ApiError(404, "NOT_FOUND", "Withdrawal not found.");
  if (w.txHash && w.txHash !== txHash) {
    throw new ApiError(422, "TX_MISMATCH", "This withdrawal was already sent in another transaction.");
  }
  if (w.status === "CONFIRMED" || w.status === "FAILED") return respond(w, txHash);
  if (!w.txHash && Date.now() - w.createdAt.getTime() > WITHDRAW_CONFIRM_WINDOW_MS) {
    throw new ApiError(410, "QUOTE_EXPIRED", "This withdrawal is too old to confirm.");
  }

  const c = baseClient();
  let tx;
  try {
    tx = await c.getTransaction({ hash: txHash });
  } catch (err) {
    if (err instanceof TransactionNotFoundError) return respond(w, txHash); // not visible yet
    throw rpcDown("getTransaction", err);
  }
  const mismatch = (reason: string) => {
    console.warn(`[withdraw] confirm rejected for ${w.id}: ${reason}`);
    return new ApiError(422, "TX_MISMATCH", "This transaction isn't the withdrawal you prepared.");
  };
  const match = matchTransaction(w, { from: tx.from, to: tx.to, input: tx.input, value: tx.value, chainId: tx.chainId });
  if (!match.ok) throw mismatch(match.reason);

  let receipt = null;
  try {
    receipt = await c.getTransactionReceipt({ hash: txHash });
  } catch (err) {
    if (!(err instanceof TransactionReceiptNotFoundError)) throw rpcDown("getTransactionReceipt", err);
  }
  if (receipt) {
    // An identical transfer the user made earlier isn't this withdrawal.
    const block = await c.getBlock({ blockNumber: receipt.blockNumber }).catch((err) => {
      throw rpcDown("getBlock", err);
    });
    if (Number(block.timestamp) * 1000 < w.createdAt.getTime() - 60_000) throw mismatch("mined before it was prepared");
  }

  await markSent(w, txHash, meta);
  if (!receipt) return respond((await load()) ?? w, txHash);

  let update: Prisma.WithdrawalUpdateManyMutationInput;
  const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? BigInt(0);
  const mined = {
    blockNumber: receipt.blockNumber,
    networkFeeWei: (receipt.gasUsed * receipt.effectiveGasPrice + l1Fee).toString(),
    confirmedAt: new Date(),
  };
  if (receipt.status !== "success") {
    update = { ...mined, status: "FAILED", failureReason: "The transaction failed on Base. Nothing was sent." };
  } else if (isNative(w.tokenAddress)) {
    update = { ...mined, status: "CONFIRMED", receivedRaw: w.amountRaw };
  } else {
    const received = netTransfer(receipt.logs, w.tokenAddress, w.toAddress);
    const cap = BigInt(w.amountRaw);
    update =
      received > BigInt(0)
        ? { ...mined, status: "CONFIRMED", receivedRaw: (received > cap ? cap : received).toString() }
        : { ...mined, status: "FAILED", failureReason: "The token didn't reach the address." };
  }
  await prisma.withdrawal.updateMany({ where: { id: w.id, status: "PENDING" }, data: update });
  return respond((await load()) ?? w, txHash);
}

/** PREPARED -> PENDING with its transaction, once, with a security event. */
async function markSent(w: WithdrawalRow, txHash: Hex, meta: RequestMeta | null): Promise<void> {
  try {
    await prisma.$transaction(async (db) => {
      const moved = await db.withdrawal.updateMany({
        where: { id: w.id, status: "PREPARED" },
        data: { status: "PENDING", txHash, sentAt: new Date() },
      });
      if (moved.count !== 1) return;
      await db.securityEvent.create({
        data: { userId: w.userId, type: "withdrawal_sent", source: "app", address: w.toAddress, ...(meta ?? {}) },
      });
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      throw new ApiError(422, "TX_MISMATCH", "This transaction was already recorded.");
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ history */

const CURSOR_RE = /^wd_[0-9a-f-]{36}$/;

/** Withdrawals that were sent; null for a malformed cursor. */
export async function listWithdrawals(userId: string, opts: { cursor?: string; limit: number }): Promise<WithdrawalsPage | null> {
  if (opts.cursor && !CURSOR_RE.test(opts.cursor)) return null;
  if (opts.cursor && !(await prisma.withdrawal.count({ where: { id: opts.cursor, userId } }))) return null;
  const rows = await prisma.withdrawal.findMany({
    where: { userId, status: { not: "PREPARED" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, opts.limit);
  const logo = await logos(Array.from(new Set(page.map((r) => r.tokenAddress))));
  return {
    withdrawals: page.map((r) => presentWithdrawal(r, logo.get(r.tokenAddress) ?? null)),
    nextCursor: rows.length > opts.limit ? page[page.length - 1].id : null,
  };
}
