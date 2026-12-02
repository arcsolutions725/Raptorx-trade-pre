/**
 * 0x Swap API v2 (AllowanceHolder) on Base. Server only: the API key never
 * leaves the server.
 *
 * Every response is checked before use (defense in depth), so a wrong or
 * tampered 0x response can't make a user sign a harmful transaction:
 * - the transaction calls the pinned AllowanceHolder with the quoted ETH value;
 * - its calldata is decoded: AllowanceHolder.exec must grant the sell token,
 *   for exactly the sell amount, to a 0x Settler listed in 0x's on-chain
 *   registry (operator == target), and the Settler call must pay the taker,
 *   in the requested buy token, at least the quoted minimum;
 * - the tokens, amounts and approval spender are the ones requested, and the
 *   guaranteed minimum honours the user's slippage.
 * A response that fails any check is treated as an upstream failure and never
 * reaches the user.
 */
import { decodeFunctionData, getAddress, isHex, parseAbi } from "viem";
import { BASE_CHAIN_ID, type Address, type Hex } from "@/lib/contracts/trading";
import { ApiError, describeError } from "@/lib/http/apiError";
import { ALLOWANCE_HOLDER, zeroExApiKey, type FeeConfig } from "./config";
import { baseClient, cleanText, isNative } from "./chain";

const API = "https://api.0x.org/swap/allowance-holder";
const TIMEOUT_MS = 8_000;

export interface ZeroExRequest {
  sellToken: Address;
  buyToken: Address;
  /** Base units of sellToken. */
  sellAmount: bigint;
  taker: Address;
  slippageBps: number;
  fee: FeeConfig | null;
  /** The token the fees are taken in: always the pay token (ETH or USDC). */
  feeToken: Address;
}

export interface ZeroExFee {
  amount: bigint;
  token: string;
}

export interface ZeroExResult {
  sellAmount: bigint;
  buyAmount: bigint;
  minBuyAmount: bigint;
  integratorFee: ZeroExFee | null;
  zeroExFee: ZeroExFee | null;
  totalNetworkFeeWei: bigint | null;
  /** Set when the taker's allowance for sellToken is too low. */
  allowanceShortfall: { actual: bigint; spender: Address } | null;
  /** Set when the taker holds less sellToken than sellAmount. */
  balanceShortfall: { actual: bigint; expected: bigint } | null;
  /** Token taxes 0x detected, in bps (honeypot signal). */
  taxes: { buyTokenBuyBps: number; buyTokenSellBps: number; sellTokenSellBps: number };
  transaction: { to: Address; data: Hex; value: bigint; gas: bigint | null } | null;
  /** Where the swap goes. Display only. */
  route: ZeroExRoute | null;
}

export interface ZeroExRoute {
  /** Lowercase addresses along the largest part of the swap (native ETH appears as WETH). */
  path: string[];
  /** Symbols 0x gives for those addresses, cleaned (they are chosen by token creators). */
  symbols: Map<string, string>;
  /** Exchange names, largest part first. */
  sources: string[];
}

/* ---------------------------------------------------------------- calldata */

const ALLOWANCE_HOLDER_ABI = parseAbi([
  "function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)",
]);
const SETTLER_ABI = parseAbi([
  "function execute((address recipient, address buyToken, uint256 minAmountOut) slippage, bytes[] actions, bytes32 zid) payable returns (bool)",
]);
/** 0x's Settler registry (an ERC-721: token id 2 = the taker-submitted Settler). */
const SETTLER_REGISTRY: Address = "0x00000000000004533Fe15556B1E086BB1A72cEae";
const REGISTRY_ABI = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function prev(uint128 feature) view returns (address)",
]);
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

let settlerCache: { at: number; set: Set<string> } | null = null;

/**
 * Current and previous 0x Settler addresses, read from 0x's on-chain registry
 * (cached 5 minutes). Fails closed: without the registry, no quote is given.
 */
export async function allowedSettlers(): Promise<Set<string>> {
  if (settlerCache && Date.now() - settlerCache.at < 5 * 60_000) return settlerCache.set;
  try {
    const c = baseClient();
    const [current, previous] = await Promise.all([
      c.readContract({ address: SETTLER_REGISTRY, abi: REGISTRY_ABI, functionName: "ownerOf", args: [BigInt(2)] }),
      c.readContract({ address: SETTLER_REGISTRY, abi: REGISTRY_ABI, functionName: "prev", args: [BigInt(2)] }).catch(() => null),
    ]);
    const set = new Set([current, previous].filter((a): a is Address => !!a && a !== ZERO_ADDRESS).map((a) => a.toLowerCase()));
    if (!set.size) throw new Error("empty registry");
    settlerCache = { at: Date.now(), set };
    return set;
  } catch (err) {
    if (settlerCache) return settlerCache.set; // keep the last known good list during an RPC blip
    throw upstream("Settler registry unavailable", describeError(err));
  }
}

/** Checks what the swap transaction actually does, not just where it goes. */
function checkCalldata(req: ZeroExRequest, data: Hex, minBuyAmount: bigint, settlers: Set<string>): void {
  let outer, inner;
  try {
    outer = decodeFunctionData({ abi: ALLOWANCE_HOLDER_ABI, data });
  } catch {
    throw upstream("calldata is not AllowanceHolder.exec");
  }
  const [operator, token, amount, target, innerData] = outer.args;
  const expectedToken = isNative(req.sellToken) ? ZERO_ADDRESS : req.sellToken.toLowerCase();
  if (operator.toLowerCase() !== target.toLowerCase()) throw upstream("exec operator != target");
  if (!settlers.has(target.toLowerCase())) throw upstream("exec target is not a registered 0x Settler", target);
  if (token.toLowerCase() !== expectedToken) throw upstream("exec token mismatch");
  if (amount !== req.sellAmount) throw upstream("exec amount mismatch");
  try {
    inner = decodeFunctionData({ abi: SETTLER_ABI, data: innerData });
  } catch {
    throw upstream("Settler calldata is not execute()");
  }
  const slippage = inner.args[0];
  if (slippage.recipient.toLowerCase() !== req.taker.toLowerCase()) throw upstream("swap pays someone other than the taker");
  if (slippage.buyToken.toLowerCase() !== req.buyToken.toLowerCase()) throw upstream("Settler buyToken mismatch");
  if (slippage.minAmountOut < minBuyAmount) throw upstream("Settler minAmountOut below the quoted minimum");
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const big = (v: unknown): bigint | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v);
  return /^[0-9]{1,78}$/.test(s) ? BigInt(s) : null;
};
const bps = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const fee = (v: Json | null | undefined): ZeroExFee | null => {
  const amount = big(v?.amount);
  return amount != null && typeof v?.token === "string" ? { amount, token: v.token.toLowerCase() } : null;
};

function upstream(reason: string, detail?: unknown): ApiError {
  console.error(`[0x] ${reason}`, detail ?? "");
  return new ApiError(503, "UPSTREAM_UNAVAILABLE", "Swaps are temporarily unavailable. Please try again.");
}

async function call(kind: "price" | "quote", req: ZeroExRequest): Promise<Json> {
  const key = zeroExApiKey();
  if (!key) throw upstream("ZEROX_API_KEY is not set");

  const params = new URLSearchParams({
    chainId: String(BASE_CHAIN_ID),
    sellToken: req.sellToken,
    buyToken: req.buyToken,
    sellAmount: req.sellAmount.toString(),
    taker: req.taker,
    slippageBps: String(req.slippageBps),
  });
  if (req.fee) {
    params.set("swapFeeBps", String(req.fee.bps));
    params.set("swapFeeRecipient", req.fee.recipient);
    params.set("swapFeeToken", req.feeToken);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API}/${kind}?${params}`, {
      headers: { "0x-api-key": key, "0x-version": "v2", accept: "application/json" },
      cache: "no-store",
      signal: ctrl.signal,
    });
  } catch (err) {
    throw upstream(`${kind} request failed`, describeError(err));
  } finally {
    clearTimeout(timer);
  }

  let body: Json = {};
  try {
    body = (await res.json()) as Json;
  } catch {
    /* handled below */
  }

  if (res.status === 400 || res.status === 422) {
    const name = String(body?.name ?? "");
    console.warn(`[0x] ${kind} rejected: ${name}`, JSON.stringify(body?.data ?? {}).slice(0, 300));
    if (/TOO_SMALL|AMOUNT/i.test(name)) {
      throw new ApiError(422, "AMOUNT_TOO_SMALL", "This amount is too small to trade.");
    }
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", "No route for this token or amount. Try another amount.");
  }
  if (!res.ok) throw upstream(`${kind} HTTP ${res.status}`, String(body?.name ?? ""));
  if (body.liquidityAvailable === false) {
    throw new ApiError(422, "INSUFFICIENT_LIQUIDITY", "No route for this token or amount. Try another amount.");
  }
  return body;
}

function parse(kind: "price" | "quote", req: ZeroExRequest, j: Json, settlers?: Set<string>): ZeroExResult {
  const sellAmount = big(j.sellAmount);
  const buyAmount = big(j.buyAmount);
  const minBuyAmount = big(j.minBuyAmount);
  if (sellAmount == null || buyAmount == null || minBuyAmount == null) throw upstream("missing amounts");

  // The response must describe exactly what was asked for.
  if (String(j.sellToken).toLowerCase() !== req.sellToken.toLowerCase()) throw upstream("sellToken mismatch");
  if (String(j.buyToken).toLowerCase() !== req.buyToken.toLowerCase()) throw upstream("buyToken mismatch");
  if (sellAmount !== req.sellAmount) throw upstream("sellAmount mismatch");
  if (buyAmount <= BigInt(0) || minBuyAmount <= BigInt(0) || minBuyAmount > buyAmount) {
    throw upstream("bad buy amounts");
  }
  // The guaranteed minimum must honour the slippage the user chose
  // (5 bps of rounding tolerance).
  const floor = (buyAmount * BigInt(10_000 - req.slippageBps - 5)) / BigInt(10_000);
  if (minBuyAmount < floor) throw upstream("minBuyAmount below the slippage floor");

  const allowance = j.issues?.allowance;
  let allowanceShortfall: ZeroExResult["allowanceShortfall"] = null;
  if (allowance && !isNative(req.sellToken)) {
    const spender = String(allowance.spender ?? "");
    if (spender.toLowerCase() !== ALLOWANCE_HOLDER.toLowerCase()) throw upstream("unexpected spender", spender);
    allowanceShortfall = { actual: big(allowance.actual) ?? BigInt(0), spender: ALLOWANCE_HOLDER };
  }
  const balance = j.issues?.balance;
  const balanceShortfall = balance
    ? { actual: big(balance.actual) ?? BigInt(0), expected: big(balance.expected) ?? sellAmount }
    : null;

  let transaction: ZeroExResult["transaction"] = null;
  if (kind === "quote") {
    const t = j.transaction ?? {};
    const to = String(t.to ?? "");
    const value = big(t.value);
    if (to.toLowerCase() !== ALLOWANCE_HOLDER.toLowerCase()) throw upstream("transaction.to is not AllowanceHolder", to);
    if (typeof t.data !== "string" || !isHex(t.data) || t.data.length < 10) throw upstream("bad calldata");
    const expectedValue = isNative(req.sellToken) ? req.sellAmount : BigInt(0);
    if (value !== expectedValue) throw upstream("transaction.value mismatch");
    if (!settlers) throw upstream("no Settler list");
    checkCalldata(req, t.data as Hex, minBuyAmount, settlers);
    transaction = { to: getAddress(ALLOWANCE_HOLDER), data: t.data as Hex, value, gas: big(t.gas) };
  }

  const integratorFee = fee(j.fees?.integratorFee);
  if (req.fee && integratorFee && integratorFee.token !== req.feeToken.toLowerCase()) {
    throw upstream("fee taken in an unexpected token");
  }

  return {
    sellAmount,
    buyAmount,
    minBuyAmount,
    integratorFee,
    zeroExFee: fee(j.fees?.zeroExFee),
    totalNetworkFeeWei: big(j.totalNetworkFee),
    allowanceShortfall,
    balanceShortfall,
    taxes: {
      buyTokenBuyBps: bps(j.tokenMetadata?.buyToken?.buyTaxBps),
      buyTokenSellBps: bps(j.tokenMetadata?.buyToken?.sellTaxBps),
      sellTokenSellBps: bps(j.tokenMetadata?.sellToken?.sellTaxBps),
    },
    transaction,
    route: parseRoute(j.route),
  };
}

/** Follows the largest part of the swap through 0x's list of fills. Pure. */
export function parseRoute(route: unknown): ZeroExRoute | null {
  const r = (route ?? {}) as Json;
  const fills = (Array.isArray(r.fills) ? r.fills : []).slice(0, 200).flatMap((f: Json) => {
    const from = String(f?.from ?? "").toLowerCase();
    const to = String(f?.to ?? "").toLowerCase();
    const part = bps(f?.proportionBps);
    return /^0x[0-9a-f]{40}$/.test(from) && /^0x[0-9a-f]{40}$/.test(to) && from !== to && part > 0
      ? [{ from, to, part, source: cleanText(f?.source, 32) }]
      : [];
  });
  if (!fills.length) return null;

  const out = new Map<string, Map<string, number>>();
  const bySource = new Map<string, number>();
  const targets = new Set(fills.map((f) => f.to));
  for (const f of fills) {
    const next = out.get(f.from) ?? new Map<string, number>();
    next.set(f.to, (next.get(f.to) ?? 0) + f.part);
    out.set(f.from, next);
    if (f.source) bySource.set(f.source, (bySource.get(f.source) ?? 0) + f.part);
  }
  // The token nothing flows into is what is sold.
  const start = fills.find((f) => !targets.has(f.from))?.from;
  if (!start) return null;
  const path = [start];
  for (let next = out.get(start); next && path.length < 8; next = out.get(path[path.length - 1])) {
    const [best] = [...next].filter(([a]) => !path.includes(a)).sort((a, b) => b[1] - a[1]);
    if (!best) break;
    path.push(best[0]);
  }
  const symbols = new Map<string, string>();
  for (const t of (Array.isArray(r.tokens) ? r.tokens : []).slice(0, 50) as Json[]) {
    const symbol = cleanText(t?.symbol, 16);
    if (symbol) symbols.set(String(t?.address ?? "").toLowerCase(), symbol);
  }
  const sources = [...bySource].sort((a, b) => b[1] - a[1]).map(([s]) => s).slice(0, 8);
  return { path, symbols, sources };
}

let ethUsdCache: { at: number; price: number } | null = null;

/** ETH price in USD from a 0x ETH->USDC price (backup for when market data is down). */
export async function zeroExEthPriceUsd(): Promise<number | null> {
  if (ethUsdCache && Date.now() - ethUsdCache.at < 30_000) return ethUsdCache.price;
  const key = zeroExApiKey();
  if (!key) return null;
  const sellAmount = BigInt(10) ** BigInt(17); // 0.1 ETH
  const params = new URLSearchParams({
    chainId: String(BASE_CHAIN_ID),
    sellToken: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    buyToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    sellAmount: sellAmount.toString(),
  });
  try {
    const res = await fetch(`${API}/price?${params}`, {
      headers: { "0x-api-key": key, "0x-version": "v2" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Json;
    const out = big(j.buyAmount);
    if (out == null) return null;
    const gross = out + (fee(j.fees?.zeroExFee)?.amount ?? BigInt(0));
    const price = (Number(gross) / 1e6) * 10; // USDC (6 decimals) per 0.1 ETH -> per ETH
    if (!Number.isFinite(price) || price <= 0) return null;
    ethUsdCache = { at: Date.now(), price };
    return price;
  } catch {
    return null;
  }
}

/** Indicative price: nothing to sign. */
export async function zeroExPrice(req: ZeroExRequest): Promise<ZeroExResult> {
  return parse("price", req, await call("price", req));
}

/** Firm quote with the transaction for `taker` to send. */
export async function zeroExQuote(
  req: ZeroExRequest,
  deps: { settlers: () => Promise<Set<string>> } = { settlers: allowedSettlers },
): Promise<ZeroExResult> {
  const [settlers, body] = await Promise.all([deps.settlers(), call("quote", req)]);
  return parse("quote", req, body, settlers);
}
