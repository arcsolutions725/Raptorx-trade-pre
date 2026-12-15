/**
 * Any-coin deposits contract (src/lib/anyDeposit): coins sent to the user's
 * RaptorX address on another EVM network become ETH on Base. Same conventions
 * as trading.ts (Bearer auth, raw amounts as strings, ApiErrorBody errors).
 * Ships to the browser: no server-only imports.
 *
 * Flow, run by the app while the user is signed in (useAnyCoinDeposits):
 *   1. GET  ANY_DEPOSIT_API.state  -> AnyDepositState: coins found on other networks
 *   2. POST ANY_DEPOSIT_API.quote  -> ConvertQuote: the Relay transaction(s) for one coin
 *   3. the browser checks them (assertConvertQuote), approves the exact amount if
 *      needed and sends the deposit from the user's own wallet
 *   4. POST ANY_DEPOSIT_API.status -> ConvertStatus; repeat while "sent"
 * The server never signs or moves anything: only the user's own wallet can.
 */
import { z } from "zod";
import { addressSchema, rawAmountSchema, txHashSchema, type Address, type Hex } from "./trading";
import { isRelayContract, originChain } from "@/lib/anyDeposit/chains";

export const ANY_DEPOSIT_API = {
  state: "/api/deposits/convert",
  quote: "/api/deposits/convert/quote",
  status: "/api/deposits/convert/status",
} as const;

/**
 * ready: will be converted · small: under the minimum · needs-gas: the wallet
 * pays its own gas on that network and has too little of its coin ·
 * converting: a conversion is running · failed: the last try failed; tried
 * again after `retryAt`.
 */
export type HoldingStatus = "ready" | "small" | "needs-gas" | "converting" | "failed";

/**
 * no-route: Relay can't sell it · too-small: under the minimum at Relay's price ·
 * gas: the wallet couldn't pay gas · send: the wallet didn't send ·
 * expired: quoted but never sent · relay: Relay didn't fill.
 */
export type ConvertFailCode = "no-route" | "too-small" | "gas" | "send" | "expired" | "relay";

export interface AnyDepositHolding {
  chainId: number;
  chainName: string;
  /** null: the network's own coin (ETH, POL, ...) */
  token: Address | null;
  symbol: string;
  name: string;
  decimals: number;
  /** Whole balance, base units. */
  balance: string;
  /** What would be converted: the balance, less the gas reserve where the wallet pays its own gas. */
  amount: string;
  /** USD value of `amount` (Alchemy price); null when unpriced. */
  usd: number | null;
  logo: string | null;
  status: HoldingStatus;
  failCode: ConvertFailCode | null;
  /** ISO time the next try is allowed (failed). */
  retryAt: string | null;
}

export type ConversionStatus = "pending" | "sent" | "success" | "failed" | "refunded";

export interface AnyDepositConversion {
  id: string;
  chainId: number;
  chainName: string;
  token: Address | null;
  symbol: string;
  decimals: number;
  amount: string;
  amountUsd: number | null;
  feeUsd: number | null;
  /** Wei of ETH on Base, as quoted. */
  ethOut: string | null;
  ethOutUsd: number | null;
  status: ConversionStatus;
  failCode: ConvertFailCode | null;
  depositTxUrl: string | null;
  fillTxUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnyDepositChain {
  id: number;
  name: string;
  nativeSymbol: string;
  /** false: the wallet pays its own gas there (Polygon, BNB Chain) */
  sponsored: boolean;
}

export interface AnyDepositState {
  /** false until the server is set up (Alchemy key + fee address); nothing else is filled then. */
  enabled: boolean;
  /** The RaptorX Base address the coins are read from and the ETH goes to. */
  wallet: Address | null;
  minUsd: number;
  flatFeeUsd: number;
  /** The percentage part of the fee, in bps (10 = 0.1%). */
  feeBps: number;
  chains: AnyDepositChain[];
  holdings: AnyDepositHolding[];
  /** Latest conversions, newest first. */
  conversions: AnyDepositConversion[];
  /** Networks whose balances couldn't be read this time. */
  unreadChains: string[];
}

export const convertQuoteRequestSchema = z
  .object({
    chainId: z.number().int().positive(),
    token: addressSchema.nullable(),
    amount: rawAmountSchema,
    /** "Try now" on a coin that failed: skips the wait after a failed try (limited per user). */
    retry: z.boolean().optional(),
  })
  .strict();
export type ConvertQuoteRequest = z.input<typeof convertQuoteRequestSchema>;

export interface ConvertTx {
  chainId: number;
  to: Address;
  data: Hex;
  /** Wei of the network's own coin, decimal string. */
  value: string;
  /**
   * Relay's gas limit for it (decimal string), when its quote gives one. The wallet's own estimate can be
   * too tight for a swap route: a CAKE deposit on BNB Chain failed out of gas at 591,524 where Relay
   * suggested 730,472 (2026-12-15).
   */
  gas?: string;
}

export interface ConvertQuote {
  /** The conversion's id here (for the status calls). */
  id: string;
  /** Relay's request id. */
  requestId: string;
  wallet: Address;
  chainId: number;
  token: Address | null;
  symbol: string;
  decimals: number;
  amount: string;
  usdIn: number;
  feeUsd: number;
  ethOut: string;
  ethOutUsd: number | null;
  /** approve(spender, amount) on the token first, unless the allowance already covers it. The browser builds it. */
  approval: { token: Address; spender: Address; amount: string } | null;
  deposit: ConvertTx;
  /** Gas paid by Privy on this network. */
  sponsored: boolean;
}

export const convertStatusRequestSchema = z
  .object({
    id: z.string().min(1).max(40),
    txHash: txHashSchema.optional(),
    /** The wallet couldn't send: gas (no gas / sponsorship off) or send (anything else). */
    failed: z.enum(["gas", "send"]).optional(),
  })
  .strict();
export type ConvertStatusRequest = z.input<typeof convertStatusRequestSchema>;

export interface ConvertStatus {
  id: string;
  status: ConversionStatus;
  failCode: ConvertFailCode | null;
  ethOut: string | null;
  fillTxUrl: string | null;
}

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Throws unless the quote only moves the stated coin into Relay on its own
 * network: the deposit goes to a pinned Relay contract with the right coin
 * amount, and an approval names the coin and a pinned Relay spender for the
 * exact amount. Run by the server on Relay's answer and by the browser before
 * signing.
 */
/** Upper bound on a deposit's gas limit (Relay's swap routes use under 1M; a wrong number mustn't drain gas). */
export const MAX_DEPOSIT_GAS = 3_000_000;

export function assertConvertQuote(q: ConvertQuote, wallet?: string): void {
  const bad: (why: string) => never = (why) => {
    throw new Error(`This conversion doesn't look right (${why}), so it wasn't sent.`);
  };
  const chain = originChain(q.chainId);
  if (!chain) bad("network");
  if (wallet && !same(q.wallet, wallet)) bad("wallet");
  if (!/^[1-9][0-9]{0,77}$/.test(q.amount)) bad("amount");
  const d = q.deposit;
  if (d.chainId !== q.chainId) bad("network");
  if (!isRelayContract(q.chainId, d.to)) bad("contract");
  if (!/^0x[0-9a-fA-F]*$/.test(d.data) || d.data.length < 10) bad("data");
  if (d.value !== (q.token ? "0" : q.amount)) bad("value");
  if (d.gas !== undefined && !(/^[1-9][0-9]{4,7}$/.test(d.gas) && Number(d.gas) <= MAX_DEPOSIT_GAS)) bad("gas");
  if (q.approval) {
    if (!q.token || !same(q.approval.token, q.token)) bad("approval token");
    if (!isRelayContract(q.chainId, q.approval.spender)) bad("approval spender");
    if (q.approval.amount !== q.amount) bad("approval amount");
  }
}
