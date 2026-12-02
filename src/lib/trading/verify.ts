/**
 * Checks a sent swap transaction against the quote RaptorX gave, and reads the
 * real amounts from its receipt. Pure (no I/O): the confirm route fetches the
 * transaction and receipt and passes them in, so these rules are unit-tested.
 *
 * Nothing the browser reports is trusted: the trade is recorded only if the
 * transaction came from the quoted wallet, called the quoted contract with the
 * exact quoted calldata and ETH value, on Base, and amounts come from the
 * on-chain Transfer logs.
 */
import { keccak256, type Hex } from "viem";
import { BASE_CHAIN_ID } from "@/lib/contracts/trading";

/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export interface QuoteForVerify {
  walletAddress: string;
  side: "BUY" | "SELL";
  tokenAddress: string;
  payTokenAddress: string;
  payIsNative: boolean;
  sellAmountRaw: string;
  minBuyAmountRaw: string;
  buyAmountRaw: string;
  txTo: string;
  txDataHash: string;
  txValue: string;
}

export interface TxForVerify {
  from: string;
  to: string | null;
  input: Hex;
  value: bigint;
  chainId?: number | null;
}

export interface LogForVerify {
  address: string;
  topics: readonly (Hex | string)[];
  data: Hex | string;
}

export interface ReceiptForVerify {
  status: "success" | "reverted";
  blockNumber: bigint;
  logs: readonly LogForVerify[];
}

export type MatchResult = { ok: true } | { ok: false; reason: string };

/** Does the transaction match what the user was asked to sign, exactly? */
export function matchTransaction(
  quote: Pick<QuoteForVerify, "walletAddress" | "txTo" | "txDataHash" | "txValue">,
  tx: TxForVerify,
): MatchResult {
  if (tx.chainId != null && Number(tx.chainId) !== BASE_CHAIN_ID) return { ok: false, reason: "wrong chain" };
  if (tx.from.toLowerCase() !== quote.walletAddress.toLowerCase()) return { ok: false, reason: "sender is not the quoted wallet" };
  if (!tx.to || tx.to.toLowerCase() !== quote.txTo.toLowerCase()) return { ok: false, reason: "wrong contract" };
  if (keccak256(tx.input).toLowerCase() !== quote.txDataHash.toLowerCase()) return { ok: false, reason: "calldata differs from the quote" };
  if (tx.value.toString() !== quote.txValue) return { ok: false, reason: "ETH value differs from the quote" };
  return { ok: true };
}

const topicAddress = (t: string | undefined) => (t && t.length === 66 ? `0x${t.slice(26)}`.toLowerCase() : "");

/** Net amount of `token` the wallet received (positive) or sent (negative) in these logs. */
export function netTransfer(logs: readonly LogForVerify[], token: string, wallet: string): bigint {
  const tk = token.toLowerCase();
  const w = wallet.toLowerCase();
  let net = BigInt(0);
  for (const log of logs) {
    if (log.address.toLowerCase() !== tk) continue;
    if (String(log.topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
    if (log.topics.length !== 3) continue; // ERC-721 has 4 topics
    const from = topicAddress(String(log.topics[1]));
    const to = topicAddress(String(log.topics[2]));
    const data = String(log.data);
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(data)) continue;
    const value = BigInt(data);
    if (to === w) net += value;
    if (from === w) net -= value;
  }
  return net;
}

export type AmountsResult =
  | {
      ok: true;
      tokenAmountRaw: bigint;
      payAmountRaw: bigint;
      payAmountSource: "logs" | "value" | "balance" | "minimum" | "quote";
      /** True when an on-chain amount exceeded what the quote allows and was capped. */
      capped: boolean;
    }
  | { ok: false; reason: string };

/** Positive slippage above this (5%) is treated as manipulation, not luck. */
const CEILING_BPS = BigInt(10_500);
const ceiling = (raw: string) => (BigInt(raw) * CEILING_BPS) / BigInt(10_000);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Amounts actually traded, from a successful receipt, never above what the
 * quote allows. (A malicious token can move extra tokens or USDC to or from
 * the wallet inside the same transaction; capping keeps such tricks from
 * inflating recorded value, PnL or points.)
 * - buy: tokens received (net Transfer in, at most 105% of the quote); ETH
 *   spent = tx value (= the quote); USDC spent = net Transfer out, at most the
 *   quoted sell amount.
 * - sell: tokens sold = net Transfer out, at most the quoted sell amount; USDC
 *   received = net Transfer in, at most 105% of the quote (else the quote);
 *   ETH received is not in the logs, so the caller passes the wallet's ETH
 *   balance change (`ethReceived`); when missing or implausible, the
 *   guaranteed minimum is recorded: never more than the user got.
 */
export function tradedAmounts(
  quote: QuoteForVerify,
  tx: TxForVerify,
  receipt: ReceiptForVerify,
  ethReceived?: bigint | null,
): AmountsResult {
  const wallet = quote.walletAddress;
  const zero = BigInt(0);
  if (quote.side === "BUY") {
    const tokenIn = netTransfer(receipt.logs, quote.tokenAddress, wallet);
    if (tokenIn <= zero) return { ok: false, reason: "no tokens received" };
    const tokenCap = ceiling(quote.buyAmountRaw);
    const tokenAmountRaw = tokenIn > tokenCap ? BigInt(quote.buyAmountRaw) : tokenIn;
    const tokenCapped = tokenIn > tokenCap;
    if (quote.payIsNative) {
      return { ok: true, tokenAmountRaw, payAmountRaw: tx.value, payAmountSource: "value", capped: tokenCapped };
    }
    const payOut = -netTransfer(receipt.logs, quote.payTokenAddress, wallet);
    if (payOut <= zero) return { ok: false, reason: "no payment sent" };
    const quoted = BigInt(quote.sellAmountRaw);
    return {
      ok: true,
      tokenAmountRaw,
      payAmountRaw: min(payOut, quoted),
      payAmountSource: "logs",
      capped: tokenCapped || payOut > quoted,
    };
  }

  const tokenOut = -netTransfer(receipt.logs, quote.tokenAddress, wallet);
  if (tokenOut <= zero) return { ok: false, reason: "no tokens sold" };
  const quotedSell = BigInt(quote.sellAmountRaw);
  const tokenAmountRaw = min(tokenOut, quotedSell);
  const tokenCapped = tokenOut > quotedSell;
  if (!quote.payIsNative) {
    const payIn = netTransfer(receipt.logs, quote.payTokenAddress, wallet);
    if (payIn <= zero) return { ok: false, reason: "no payment received" };
    if (payIn > ceiling(quote.buyAmountRaw)) {
      return { ok: true, tokenAmountRaw, payAmountRaw: BigInt(quote.buyAmountRaw), payAmountSource: "quote", capped: true };
    }
    return { ok: true, tokenAmountRaw, payAmountRaw: payIn, payAmountSource: "logs", capped: tokenCapped };
  }
  const minimum = BigInt(quote.minBuyAmountRaw);
  if (ethReceived != null && ethReceived >= minimum && ethReceived <= ceiling(quote.buyAmountRaw)) {
    return { ok: true, tokenAmountRaw, payAmountRaw: ethReceived, payAmountSource: "balance", capped: tokenCapped };
  }
  return { ok: true, tokenAmountRaw, payAmountRaw: minimum, payAmountSource: "minimum", capped: tokenCapped };
}
