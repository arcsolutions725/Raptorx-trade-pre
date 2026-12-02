/**
 * RaptorX withdrawals contract: sending ETH or a Base token from the user's
 * wallet to another Base address. Same conventions as trading.ts (auth, raw
 * amounts, errors). Ships to the browser: no server-only imports.
 *
 * Flow, for the user's active wallet:
 *   1. GET WITHDRAW_API.withdraw?token=  -> WithdrawOptions ("Available", Max, network fee)
 *   2. POST WITHDRAW_API.withdraw        -> WithdrawQuote (the exact transaction to sign)
 *   3. the browser checks it (isExpectedWithdrawal), signs and sends it with Privy
 *   4. POST WITHDRAW_API.confirm         -> WithdrawConfirmResponse; repeat every
 *      2 seconds while "pending"
 * The server never signs or moves anything: only the user's own wallet can.
 */
import { z } from "zod";
import {
  BASE_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  addressSchema,
  rawAmountSchema,
  txHashSchema,
  type Address,
  type EvmTransaction,
  type Hex,
  type TokenAmount,
  type TokenInfo,
} from "./trading";

/** The assets offered first. Any other Base token the wallet holds can be sent too. */
export const WITHDRAW_TOKENS: readonly { symbol: string; address: Address }[] = [
  { symbol: "ETH", address: NATIVE_ETH_ADDRESS },
  { symbol: "USDC", address: USDC_BASE_ADDRESS },
  { symbol: "WETH", address: WETH_BASE_ADDRESS },
];

/**
 * The address to send to, exactly as typed: letter case is kept, because a
 * mixed-case address carries a checksum the server uses to catch typos.
 */
export const recipientSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Enter a Base address (0x followed by 40 characters)")
  .transform((a) => a as Address);

/** GET options (query string). */
export const withdrawOptionsQuerySchema = z.strictObject({
  /** NATIVE_ETH_ADDRESS for ETH. */
  token: addressSchema,
});
export type WithdrawOptionsQuery = z.input<typeof withdrawOptionsQuerySchema>;

export interface WithdrawOptions {
  chainId: typeof BASE_CHAIN_ID;
  from: Address;
  token: TokenInfo;
  available: TokenAmount;
  /** The most that can be sent: for ETH, `available` less the network fee. 25% and 50% are of this. */
  max: TokenAmount;
  priceUsd: number | null;
  /** Estimated network fee, always paid in ETH. */
  networkFee: { wei: string; usd: number | null };
  /** False when the wallet has too little ETH for the network fee. */
  canPayNetworkFee: boolean;
}

/** POST withdraw. */
export const withdrawRequestSchema = z.strictObject({
  token: addressSchema,
  /** Base units, or "max" for everything that can be sent. */
  amount: z.union([z.literal("max"), rawAmountSchema]),
  to: recipientSchema,
});
export type WithdrawRequest = z.input<typeof withdrawRequestSchema>;

/**
 * Show these before the user signs.
 * - CONTRACT: `to` is a contract; tokens sent to one may be lost.
 * - UNUSED_ADDRESS: `to` has never been used on Base.
 * - LOOKALIKE: `to` starts and ends like an address the user knows but is a
 *   different one (a common scam: "address poisoning").
 */
export const WITHDRAW_WARNINGS = ["CONTRACT", "UNUSED_ADDRESS", "LOOKALIKE"] as const;
export type WithdrawWarningCode = (typeof WITHDRAW_WARNINGS)[number];

export interface WithdrawWarning {
  code: WithdrawWarningCode;
  level: "warning" | "danger";
  message: string;
}

export interface WithdrawTransaction extends EvmTransaction {
  /** Wei. Pass these on when signing, so "max" ETH leaves exactly enough for the fee. */
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
}

/** POST withdraw -> WithdrawQuote: the exact transaction to sign. */
export interface WithdrawQuote {
  /** Send back in the confirm call. */
  withdrawalId: string;
  chainId: typeof BASE_CHAIN_ID;
  from: Address;
  to: Address;
  token: TokenInfo;
  amount: TokenAmount;
  valueUsd: number | null;
  networkFee: { wei: string; usd: number | null };
  /** True when the user hasn't withdrawn to this address before and it isn't one of their own wallets. */
  firstTime: boolean;
  warnings: WithdrawWarning[];
  /** Ask again after this many seconds (fees and balances change). */
  expiresInSeconds: number;
  transaction: WithdrawTransaction;
}

/** POST confirm, after the wallet sends it. Safe to repeat. */
export const withdrawConfirmRequestSchema = z.strictObject({
  withdrawalId: z.string().min(1).max(64),
  txHash: txHashSchema,
});
export type WithdrawConfirmRequest = z.input<typeof withdrawConfirmRequestSchema>;

export type WithdrawalStatus = "pending" | "confirmed" | "failed";

export interface Withdrawal {
  id: string;
  status: WithdrawalStatus;
  from: Address;
  to: Address;
  token: TokenInfo;
  amount: TokenAmount;
  /** What arrived, once confirmed (less than `amount` for tokens that tax transfers). */
  received: TokenAmount | null;
  valueUsd: number | null;
  /** The network fee paid, once mined. */
  networkFeeWei: string | null;
  failureReason: string | null;
  txHash: Hex;
  explorerUrl: string;
  createdAt: string;
  confirmedAt: string | null;
}

export interface WithdrawConfirmResponse {
  status: WithdrawalStatus;
  /** null only while the transaction is not yet visible on Base. */
  withdrawal: Withdrawal | null;
  failureReason: string | null;
  explorerUrl: string;
}

/** GET history, newest first. */
export const withdrawalsQuerySchema = z.strictObject({
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type WithdrawalsQuery = z.input<typeof withdrawalsQuerySchema>;

export interface WithdrawalsPage {
  withdrawals: Withdrawal[];
  nextCursor: string | null;
}

export const WITHDRAW_API = {
  /** GET ?WithdrawOptionsQuery -> WithdrawOptions; POST WithdrawRequest -> WithdrawQuote */
  withdraw: "/api/wallet/withdraw",
  /** POST WithdrawConfirmRequest -> WithdrawConfirmResponse */
  confirm: "/api/wallet/withdraw/confirm",
  /** GET ?WithdrawalsQuery -> WithdrawalsPage */
  withdrawals: "/api/wallet/withdrawals",
} as const;

/* -------------------------------------------------------------------------- */
/* What the transaction must be                                               */
/* -------------------------------------------------------------------------- */

/** The only transaction a withdrawal may be: a plain ETH send, or the token's transfer(to, amount). */
export function withdrawCall(token: string, to: string, amountRaw: string): { to: string; data: string; value: string } {
  const recipient = to.toLowerCase();
  if (token.toLowerCase() === NATIVE_ETH_ADDRESS.toLowerCase()) return { to: recipient, data: "0x", value: amountRaw };
  const word = (hex: string) => hex.padStart(64, "0");
  return {
    to: token.toLowerCase(),
    data: `0xa9059cbb${word(recipient.slice(2))}${word(BigInt(amountRaw).toString(16))}`,
    value: "0",
  };
}

/**
 * The browser calls this before asking the user to sign: true only when the
 * quote sends exactly what the user asked for, to the address they typed.
 */
export function isExpectedWithdrawal(request: WithdrawRequest, quote: WithdrawQuote): boolean {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (quote.chainId !== BASE_CHAIN_ID || quote.transaction.chainId !== BASE_CHAIN_ID) return false;
  if (!same(quote.to, request.to) || !same(quote.token.address, request.token)) return false;
  if (request.amount !== "max" && request.amount !== quote.amount.raw) return false;
  if (!/^[1-9][0-9]{0,77}$/.test(quote.amount.raw)) return false;
  const want = withdrawCall(request.token, request.to, quote.amount.raw);
  const tx = quote.transaction;
  return same(tx.to, want.to) && same(tx.data, want.data) && tx.value === want.value;
}
