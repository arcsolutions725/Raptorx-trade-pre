/**
 * Reading Relay's answers (https://docs.relay.link): quotes, errors and
 * request status. Pure functions, no network, shared by the server routes and
 * the tests. Both quote shapes are read: v1 (`steps[].items[].data`) and v3
 * (`steps[].data` or the same items).
 */
import { decodeFunctionData, erc20Abi } from "viem";
import type { Address, Hex } from "@/lib/contracts/trading";
import { MAX_DEPOSIT_GAS, type ConvertTx } from "@/lib/contracts/anyDeposit";
import { DEST_CHAIN_ID, NATIVE_TOKEN, isRelayContract } from "./chains";

/* eslint-disable @typescript-eslint/no-explicit-any */

const same = (a?: unknown, b?: unknown) =>
  typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const num = (v: unknown): number | null => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const isAddr = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

/**
 * The app fee in USD. v1: `fees.app.amountUsd`. v3 (with RELAY_API_KEY): `fees.app.usd`, a signed string
 * ("Negative USD values represent costs", docs.relay.link/references/api/get-quote-v3), so the size is used.
 * Reading only the v1 field made every keyed quote look fee-less, and those are refused (2026-12-15).
 */
/** Relay's gas limit for a transaction (a number, or a decimal or hex string), when it's sane. */
function gasOf(v: unknown): string | undefined {
  let n: bigint | null = null;
  try {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) n = BigInt(Math.ceil(v));
    else if (typeof v === "string" && /^(0x[0-9a-fA-F]{1,16}|[0-9]{1,16})$/.test(v)) n = BigInt(v);
  } catch {
    n = null;
  }
  if (n === null || n < BigInt(21_000) || n > BigInt(MAX_DEPOSIT_GAS)) return undefined;
  return n.toString();
}

function appFeeUsdOf(json: any): number | null {
  const app = json?.fees?.app;
  const v = num(app?.usd ?? app?.amountUsd);
  return v === null ? null : Math.abs(v);
}
const isUint = (v: unknown): v is string => typeof v === "string" && /^[0-9]{1,78}$/.test(v);

export class RelayQuoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayQuoteError";
  }
}

export interface RelayPlan {
  requestId: string;
  usdIn: number;
  /** Relay's app fee in USD, as it priced it; null when it didn't say. */
  appFeeUsd: number | null;
  ethOut: string;
  ethOutUsd: number | null;
  approval: { token: Address; spender: Address; amount: string } | null;
  deposit: ConvertTx;
}

export interface RelayExpect {
  wallet: string;
  chainId: number;
  /** null for the network's own coin */
  token: string | null;
  amount: string;
}

/** The transactions of a quote step, in either API shape. */
function stepTxs(step: any): any[] {
  if (Array.isArray(step?.items)) return step.items.map((i: any) => i?.data);
  return step?.data ? [step.data] : [];
}

/**
 * Checks a Relay quote against what was asked and returns the plan. Throws
 * RelayQuoteError unless: it sells exactly `amount` of the coin on its own
 * network for ETH on Base to the same wallet; every step is a transaction on
 * that network from the wallet; approvals are approve(Relay contract, amount)
 * on the coin; and there is one other transaction, to a Relay contract, with
 * the coin amount as value for a native coin and 0 otherwise.
 */
export function planFromRelayQuote(json: any, want: RelayExpect): RelayPlan {
  const fail: (why: string) => never = (why) => {
    throw new RelayQuoteError(`Relay quote rejected: ${why}`);
  };
  const requestId = json?.requestId ?? json?.steps?.[0]?.requestId;
  if (typeof requestId !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(requestId)) fail("no request id");

  const d = json?.details;
  const inCur = d?.currencyIn?.currency;
  const outCur = d?.currencyOut?.currency;
  if (Number(inCur?.chainId) !== want.chainId) fail("input network");
  if (!same(inCur?.address, want.token ?? NATIVE_TOKEN)) fail("input coin");
  if (String(d?.currencyIn?.amount) !== want.amount) fail("input amount");
  if (Number(outCur?.chainId) !== DEST_CHAIN_ID || !same(outCur?.address, NATIVE_TOKEN)) fail("output is not ETH on Base");
  if (!same(d?.recipient, want.wallet)) fail("recipient");
  const ethOut = d?.currencyOut?.amount;
  if (!isUint(ethOut) || ethOut === "0") fail("output amount");
  const usdIn = num(d?.currencyIn?.amountUsd);
  if (usdIn === null || usdIn <= 0) fail("input value");

  const steps: any[] = Array.isArray(json?.steps) ? json.steps : [];
  if (!steps.length) fail("no steps");
  let approval: RelayPlan["approval"] = null;
  let deposit: ConvertTx | null = null;
  for (const step of steps) {
    if (step?.kind !== "transaction") fail(`step "${String(step?.id)}" is a ${String(step?.kind)}`);
    const txs = stepTxs(step);
    if (!txs.length) fail("empty step");
    for (const tx of txs) {
      if (Number(tx?.chainId) !== want.chainId) fail("transaction network");
      if (tx?.from !== undefined && !same(tx.from, want.wallet)) fail("transaction sender");
      if (!isAddr(tx?.to) || typeof tx?.data !== "string" || !/^0x[0-9a-fA-F]*$/.test(tx.data)) fail("transaction shape");
      const value = tx?.value === undefined || tx?.value === null ? "0" : String(tx.value);
      if (!isUint(value)) fail("transaction value");

      if (step.id === "approve") {
        if (!want.token || !same(tx.to, want.token) || value !== "0") fail("approval target");
        let spender = "";
        let amt = "";
        try {
          const call = decodeFunctionData({ abi: erc20Abi, data: tx.data as Hex });
          if (call.functionName !== "approve") throw new Error("not approve");
          spender = String(call.args[0]);
          amt = String(call.args[1]);
        } catch {
          fail("approval data");
        }
        if (!isRelayContract(want.chainId, spender)) fail("approval spender");
        // v3 "IDs may repeat": coins like USDT on Ethereum get approve(spender, 0) first. Harmless, and the
        // browser resets a leftover allowance itself, so it's skipped here.
        if (amt === "0") continue;
        if (amt !== want.amount) fail("approval amount");
        approval = { token: want.token.toLowerCase() as Address, spender: spender.toLowerCase() as Address, amount: want.amount };
        continue;
      }
      if (deposit) fail("more than one transaction");
      if (!isRelayContract(want.chainId, tx.to)) fail("contract");
      if (value !== (want.token ? "0" : want.amount)) fail("deposit value");
      const gas = gasOf(tx?.gas);
      deposit = { chainId: want.chainId, to: tx.to.toLowerCase() as Address, data: tx.data as Hex, value, ...(gas ? { gas } : {}) };
    }
  }
  if (!deposit) fail("no deposit transaction");
  // Relay leaves out the approval when the allowance already covers it; the browser checks the allowance
  // itself, so a coin always carries one (the deposit contract is the spender, as in every Relay route).
  if (want.token && !approval) {
    approval = { token: want.token.toLowerCase() as Address, spender: deposit!.to, amount: want.amount };
  }

  return {
    requestId,
    usdIn: usdIn!,
    appFeeUsd: appFeeUsdOf(json),
    ethOut,
    ethOutUsd: num(d?.currencyOut?.amountUsd),
    approval,
    deposit: deposit!,
  };
}

/** USD value of the input, from a quote (the first, fee-less pricing pass). */
export function quoteUsdIn(json: any): number | null {
  return num(json?.details?.currencyIn?.amountUsd);
}

/**
 * A Relay error answer, by meaning: no-route (it can't trade that coin or size),
 * too-small, or upstream (anything else: retry later).
 */
export function relayErrorKind(status: number, json: any): "no-route" | "too-small" | "upstream" {
  const code = String(json?.errorCode ?? "");
  const msg = String(json?.message ?? "");
  if (/AMOUNT_TOO_LOW|TOO_SMALL/i.test(code) || /too (low|small)/i.test(msg)) return "too-small";
  if (
    /INVALID_INPUT_CURRENCY|INVALID_OUTPUT_CURRENCY|UNSUPPORTED|NO_SWAP_ROUTES|NO_QUOTES|ROUTE|LIQUIDITY/i.test(code) ||
    /no routes?|unsupported|insufficient liquidity|invalid (input|output) currency/i.test(msg)
  ) {
    return "no-route";
  }
  return status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 429 ? "no-route" : "upstream";
}

export type RelayState = "waiting" | "pending" | "success" | "refund" | "failure" | "unknown";

/** GET /intents/status/v3 -> what happened, and the Base fill transaction once filled. */
export function relayStatusOf(json: any): { state: RelayState; fillTx: string | null; inTxs: string[] } {
  const s = String(json?.status ?? "unknown");
  const state: RelayState =
    s === "success" || s === "refund" || s === "failure" || s === "waiting" || s === "unknown"
      ? s
      : s === "depositing" || s === "pending" || s === "submitted"
        ? "pending"
        : "unknown";
  const hashes = (v: unknown) =>
    Array.isArray(v) ? v.filter((h): h is string => typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h)) : [];
  return { state, fillTx: hashes(json?.txHashes)[0] ?? null, inTxs: hashes(json?.inTxHashes) };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
