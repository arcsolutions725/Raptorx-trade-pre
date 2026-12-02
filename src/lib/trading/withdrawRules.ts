/**
 * Rules for withdrawals: where funds may go, what to warn about, and how much
 * can be sent. Pure (no I/O), so they are unit-tested.
 */
import { checksumAddress, isAddress } from "viem";
import {
  ALLOWANCE_HOLDER_ADDRESS,
  NATIVE_ETH_ADDRESS,
  USDC_BASE_ADDRESS,
  WETH_BASE_ADDRESS,
  type Address,
} from "@/lib/contracts/trading";
import type { WithdrawWarning } from "@/lib/contracts/withdraw";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Contracts that would swallow the funds, or that nobody means to pay. */
const NEVER_SEND_TO = new Set(
  [ALLOWANCE_HOLDER_ADDRESS, NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS].map((a) => a.toLowerCase()),
);

/**
 * Why funds must not be sent to `to`, or null when they may.
 * `to` keeps the letter case the user typed, so a mixed-case address with one
 * wrong character is caught by its checksum.
 */
export function recipientProblem(input: { to: string; from: string; token: string }): string | null {
  const { to, from, token } = input;
  const hex = to.slice(2);
  const hasChecksum = hex !== hex.toLowerCase() && hex !== hex.toUpperCase();
  if (!isAddress(to, { strict: false })) return "Enter a Base address (0x followed by 40 characters)";
  if (hasChecksum && checksumAddress(to.toLowerCase() as Address) !== to) {
    return "This address has a typo: its checksum doesn't match. Copy it again.";
  }
  const a = to.toLowerCase();
  if (same(a, from)) return "This is the wallet you're sending from.";
  // The zero address, burn addresses, precompiles (0x1..0xffff) and Base's system contracts.
  if (/^0x0{36}/.test(a) || /^0x0{24}(dead){4}$/.test(a) || /^0xdead0{36}$/.test(a) || /^0x0{32}deadbeef$/.test(a)) {
    return "Funds sent to this address can never be recovered.";
  }
  if (/^0x420{34}/.test(a) || NEVER_SEND_TO.has(a)) {
    return "This is a system or token contract, not a wallet. Funds sent to it would be lost.";
  }
  if (same(a, token)) return "This is the token's own contract. Tokens sent to it would be lost.";
  return null;
}

/** First and last 4 characters: what people compare when they check an address. */
const ends = (a: string) => {
  const h = a.toLowerCase().slice(2);
  return h.slice(0, 4) + h.slice(-4);
};

/** A known address that `to` looks like but isn't, or null. */
export function lookalikeOf(to: string, known: readonly string[]): string | null {
  const list = known.map((k) => k.toLowerCase());
  if (list.includes(to.toLowerCase())) return null;
  return list.find((k) => ends(k) === ends(to)) ?? null;
}

/** An account with only an EIP-7702 delegation is still a person's wallet. */
export const isContractCode = (code: string | null | undefined): boolean =>
  !!code && code !== "0x" && !/^0xef0100[0-9a-f]{40}$/i.test(code);

export function withdrawWarnings(input: {
  isContract: boolean;
  /** No code, no transactions and no ETH on Base. */
  unused: boolean;
  lookalike: string | null;
}): WithdrawWarning[] {
  const out: WithdrawWarning[] = [];
  if (input.lookalike) {
    out.push({
      code: "LOOKALIKE",
      level: "danger",
      message: "This looks like an address you know, but it's a different one. Scammers create lookalikes. Check every character.",
    });
  }
  if (input.isContract) {
    out.push({
      code: "CONTRACT",
      level: "warning",
      message: "This is a contract, not a personal wallet. Only continue if you know it can receive this asset.",
    });
  } else if (input.unused) {
    out.push({
      code: "UNUSED_ADDRESS",
      level: "warning",
      message: "This address has never been used on Base. Double-check it, and that the recipient accepts the Base network.",
    });
  }
  return out;
}

/* --------------------------------------------------------------------- fees */

const ZERO = BigInt(0);

export interface FeeInputs {
  gas: bigint;
  baseFeePerGas: bigint;
  priorityFeePerGas: bigint;
  /** Upper bound of the fee for posting the transaction to Ethereum. */
  l1Fee: bigint;
}

export interface NetworkFee {
  /** Likely cost. */
  estimateWei: bigint;
  /** What the wallet must hold for it: the node checks gas x maxFeePerGas, plus the L1 fee. */
  reserveWei: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

/** About 2 cents: room for wallets that choose a higher fee than asked. */
const MIN_RESERVE_WEI = BigInt(5_000_000_000_000);

export function networkFee(f: FeeInputs): NetworkFee {
  const two = BigInt(2);
  // Base's fee moves at most 12.5% a block; doubling leaves room for the user to sign.
  const maxFeePerGas = f.baseFeePerGas * two + f.priorityFeePerGas;
  const reserve = f.gas * maxFeePerGas + f.l1Fee * two;
  return {
    estimateWei: f.gas * (f.baseFeePerGas + f.priorityFeePerGas) + f.l1Fee,
    reserveWei: reserve > MIN_RESERVE_WEI ? reserve : MIN_RESERVE_WEI,
    maxFeePerGas,
    maxPriorityFeePerGas: f.priorityFeePerGas,
  };
}

/** The most that can be sent: ETH keeps the network fee back, tokens don't. */
export function maxSendable(balance: bigint, isEth: boolean, reserveWei: bigint): bigint {
  if (!isEth) return balance;
  return balance > reserveWei ? balance - reserveWei : ZERO;
}
