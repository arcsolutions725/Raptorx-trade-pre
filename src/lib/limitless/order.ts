/**
 * Limitless CLOB orders: amounts, the EIP-712 order, the approvals a trade needs, and the server's check of a
 * signed order. Pure (browser, server and node tests).
 *
 * Docs: developers/eip712-signing, api-reference/trading/create-order, developers/venue-system,
 * developers/migrate-to-new-trading-venues.
 * - Domain: "Limitless CTF Exchange", version "1", chainId 8453, verifyingContract = the market's venue.exchange.
 * - expiration and nonce must be 0; signatureType 0 (EOA); taker = zero address.
 * - Amounts are raw 6-decimal integers; makerAmount >= 100.
 * - GTC / FAK: price has at most 3 decimals (0.001-0.999) and price x contracts must be an exact integer.
 *   BUY: makerAmount = price x contracts (USDC), takerAmount = contracts. SELL: the reverse.
 * - FOK (market order): no price; BUY makerAmount = USDC to spend, SELL makerAmount = shares; takerAmount = 1.
 * - feeRateBps: 0 on new venues (venue.feeModuleType "COLLATERAL"); on legacy venues the owner's
 *   effectiveFeeRateBps when metadata.fee is true, else 0. A wrong rate answers FEE_RATE_MISMATCH with the rate.
 */
import { getAddress, isAddress } from "viem";

export const LIMITLESS_CHAIN_ID = 8453;
export const LIMITLESS_DOMAIN_NAME = "Limitless CTF Exchange";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
/** Limitless's Conditional Tokens (ERC-1155) on Base: user-guide/smart-contracts. Markets don't carry it. */
export const LIMITLESS_CTF_ADDRESS = "0xC9c98965297Bc527861c898329Ee280632B76e18" as const;
/** Native USDC on Base (each market also names it in collateralToken.address). */
export const LIMITLESS_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;

const RAW = 1_000_000;
/** Contracts move in 0.001-share steps: with a 3-decimal price, price x contracts is then always exact. */
export const CONTRACTS_TICK = 1000;
/** The API's only size floor (raw units). */
export const MIN_MAKER_AMOUNT = 100;
/** New venues reserve up to 5% of a buy for the taker fee (standard rate). */
export const NEW_VENUE_FEE_RESERVE_BPS = 500;

export type LimitlessSide = "BUY" | "SELL";
export type LimitlessOrderType = "GTC" | "FAK" | "FOK";

/** A market's `venue` from GET /markets/:slug. */
export interface LimitlessVenue {
  exchange: string;
  /** NegRisk adapter; null on simple markets. */
  adapter?: string | null;
  /** New trading venues only. */
  feeModule?: string | null;
  /** "COLLATERAL" on new trading venues. */
  feeModuleType?: string | null;
}

export function isNewVenue(venue: LimitlessVenue | null | undefined): boolean {
  return venue?.feeModuleType === "COLLATERAL" && !!venue.feeModule && isAddress(venue.feeModule);
}

/** The fee rate to sign. `profileFeeRateBps`: the owner's rate when known (learned from FEE_RATE_MISMATCH). */
export function signedFeeRateBps(opts: {
  venue: LimitlessVenue;
  feeEnabled: boolean;
  profileFeeRateBps?: number | null;
}): number {
  if (isNewVenue(opts.venue) || !opts.feeEnabled) return 0;
  const r = opts.profileFeeRateBps;
  return typeof r === "number" && Number.isInteger(r) && r >= 0 && r <= 10_000 ? r : 0;
}

/* ------------------------------------------------------------------ amounts */

/** Dollars / shares -> raw 6-decimal units (rounded to the unit). */
export function toRaw(value: number): bigint {
  if (!Number.isFinite(value) || value <= 0) return BigInt(0);
  return BigInt(Math.round(value * RAW));
}

export function fromRaw(raw: bigint | number | string): number {
  const n = typeof raw === "bigint" ? Number(raw) : Number(raw);
  return Number.isFinite(n) ? n / RAW : 0;
}

/** Price in thousandths (1-999), rounded to 3 decimals; null outside 0.001-0.999. */
export function priceToMilli(price: number): number | null {
  if (!Number.isFinite(price)) return null;
  const milli = Math.round(price * 1000);
  return milli >= 1 && milli <= 999 ? milli : null;
}

export interface LimitlessOrderAmounts {
  makerAmount: number;
  takerAmount: number;
  /** GTC / FAK only. */
  price?: number;
}

function safe(n: bigint): number | null {
  return n > BigInt(0) && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

/**
 * Raw amounts of an order, or an error to show.
 * - BUY: `usd` to spend (limit: at most that much at `price`; market: exactly that much).
 * - SELL: `shares` to sell, never more than `sharesBalance`.
 */
export function orderAmounts(opts: {
  side: LimitlessSide;
  orderType: LimitlessOrderType;
  usd?: number;
  shares?: number;
  sharesBalance?: number;
  price?: number;
}): { ok: true; amounts: LimitlessOrderAmounts } | { ok: false; error: string } {
  const tooSmall = { ok: false as const, error: "This order is too small." };
  const zero = BigInt(0);
  const thousand = BigInt(1000);
  const tick = BigInt(CONTRACTS_TICK);

  let sellRaw = zero;
  if (opts.side === "SELL") {
    sellRaw = toRaw(opts.shares ?? 0);
    if (opts.sharesBalance !== undefined) {
      const bal = toRaw(opts.sharesBalance);
      if (sellRaw > bal) sellRaw = bal;
    }
    if (sellRaw <= zero) return { ok: false, error: "You have no shares to sell." };
  }

  if (opts.orderType === "FOK") {
    const maker = opts.side === "BUY" ? toRaw(opts.usd ?? 0) : sellRaw;
    const makerAmount = safe(maker);
    if (makerAmount === null || makerAmount < MIN_MAKER_AMOUNT) return tooSmall;
    return { ok: true, amounts: { makerAmount, takerAmount: 1 } };
  }

  const milli = priceToMilli(opts.price ?? NaN);
  if (milli === null) return { ok: false, error: "Price must be between 0.1¢ and 99.9¢." };
  const m = BigInt(milli);

  let contracts: bigint;
  if (opts.side === "BUY") {
    const budget = toRaw(opts.usd ?? 0);
    contracts = ((budget * thousand) / m / tick) * tick;
  } else {
    contracts = (sellRaw / tick) * tick;
  }
  const collateral = (m * contracts) / thousand; // exact: contracts is a multiple of 1000
  const c = safe(contracts);
  const usdc = safe(collateral);
  if (c === null || usdc === null) return tooSmall;
  const makerAmount = opts.side === "BUY" ? usdc : c;
  const takerAmount = opts.side === "BUY" ? c : usdc;
  if (makerAmount < MIN_MAKER_AMOUNT) return tooSmall;
  return { ok: true, amounts: { makerAmount, takerAmount, price: milli / 1000 } };
}

/** USDC (raw) a buy needs in the wallet: the amount plus, on new fee-enabled venues, the 5% fee reserve. */
export function buyCashNeededRaw(makerAmount: number, venue: LimitlessVenue, feeEnabled: boolean): bigint {
  const amount = BigInt(Math.max(0, Math.floor(makerAmount)));
  if (!isNewVenue(venue) || !feeEnabled) return amount;
  return amount + (amount * BigInt(NEW_VENUE_FEE_RESERVE_BPS) + BigInt(9_999)) / BigInt(10_000);
}

/** The most a buy can spend from `balance` USDC (keeps the fee reserve on new fee-enabled venues). */
export function maxBuySpend(balance: number, venue: LimitlessVenue | null | undefined, feeEnabled: boolean): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  const spend = venue && isNewVenue(venue) && feeEnabled ? balance / (1 + NEW_VENUE_FEE_RESERVE_BPS / 10_000) : balance;
  return Math.floor(spend * 100) / 100;
}

/* -------------------------------------------------------------------- order */

/** The order as Limitless receives it (JSON). salt / tokenId are decimal strings (they exceed 2^53). */
export interface LimitlessOrder {
  salt: string;
  maker: `0x${string}`;
  signer: `0x${string}`;
  taker: typeof ZERO_ADDRESS;
  tokenId: string;
  makerAmount: number;
  takerAmount: number;
  expiration: "0";
  nonce: 0;
  feeRateBps: number;
  side: 0 | 1;
  signatureType: 0;
  /** GTC / FAK only. Not part of the signed struct. */
  price?: number;
}

export type SignedLimitlessOrder = LimitlessOrder & { signature: `0x${string}` };

/** A unique salt: ms timestamp x 1000 + random. */
export function newSalt(now = Date.now(), random = Math.random()): string {
  return (BigInt(now) * BigInt(1000) + BigInt(Math.floor(random * 1000))).toString();
}

export function buildLimitlessOrder(opts: {
  maker: string;
  tokenId: string;
  side: LimitlessSide;
  amounts: LimitlessOrderAmounts;
  feeRateBps: number;
  salt?: string;
}): LimitlessOrder {
  const maker = getAddress(opts.maker);
  const order: LimitlessOrder = {
    salt: opts.salt ?? newSalt(),
    maker,
    signer: maker,
    taker: ZERO_ADDRESS,
    tokenId: String(opts.tokenId),
    makerAmount: opts.amounts.makerAmount,
    takerAmount: opts.amounts.takerAmount,
    expiration: "0",
    nonce: 0,
    feeRateBps: opts.feeRateBps,
    side: opts.side === "BUY" ? 0 : 1,
    signatureType: 0,
  };
  if (opts.amounts.price !== undefined) order.price = opts.amounts.price;
  return order;
}

export const LIMITLESS_ORDER_TYPES = {
  Order: [
    { name: "salt", type: "uint256" },
    { name: "maker", type: "address" },
    { name: "signer", type: "address" },
    { name: "taker", type: "address" },
    { name: "tokenId", type: "uint256" },
    { name: "makerAmount", type: "uint256" },
    { name: "takerAmount", type: "uint256" },
    { name: "expiration", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "feeRateBps", type: "uint256" },
    { name: "side", type: "uint8" },
    { name: "signatureType", type: "uint8" },
  ],
} as const;

/** EIP-712 typed data for viem's signTypedData. */
export function limitlessOrderTypedData(order: LimitlessOrder, exchange: string) {
  return {
    domain: {
      name: LIMITLESS_DOMAIN_NAME,
      version: "1",
      chainId: LIMITLESS_CHAIN_ID,
      verifyingContract: getAddress(exchange),
    },
    types: LIMITLESS_ORDER_TYPES,
    primaryType: "Order" as const,
    message: {
      salt: BigInt(order.salt),
      maker: order.maker,
      signer: order.signer,
      taker: order.taker,
      tokenId: BigInt(order.tokenId),
      makerAmount: BigInt(order.makerAmount),
      takerAmount: BigInt(order.takerAmount),
      expiration: BigInt(0),
      nonce: BigInt(0),
      feeRateBps: BigInt(order.feeRateBps),
      side: order.side,
      signatureType: order.signatureType,
    },
  };
}

/* ---------------------------------------------------------------- approvals */

export type LimitlessApproval =
  | { kind: "erc20"; token: `0x${string}`; spender: `0x${string}`; label: string }
  | { kind: "erc1155"; token: `0x${string}`; spender: `0x${string}`; label: string };

/**
 * On-chain approvals a trade needs from the signing wallet (venue-system "Required token approvals"):
 * BUY: USDC -> venue.exchange. SELL: shares (CTF) -> venue.exchange, and -> venue.adapter on NegRisk markets.
 * New venues, every order but postOnly: USDC -> venue.feeModule. All spenders come from the market's venue.
 */
export function requiredApprovals(opts: {
  side: LimitlessSide;
  venue: LimitlessVenue;
  postOnly?: boolean;
  usdc?: string;
}): LimitlessApproval[] {
  const usdc = getAddress(opts.usdc && isAddress(opts.usdc) ? opts.usdc : LIMITLESS_USDC_ADDRESS);
  const out: LimitlessApproval[] = [];
  const exchange = getAddress(opts.venue.exchange);
  if (opts.side === "BUY") {
    out.push({ kind: "erc20", token: usdc, spender: exchange, label: "USDC for trading" });
  } else {
    out.push({ kind: "erc1155", token: LIMITLESS_CTF_ADDRESS, spender: exchange, label: "your shares for trading" });
    if (opts.venue.adapter && isAddress(opts.venue.adapter)) {
      out.push({ kind: "erc1155", token: LIMITLESS_CTF_ADDRESS, spender: getAddress(opts.venue.adapter), label: "your shares for this market" });
    }
  }
  if (isNewVenue(opts.venue) && !opts.postOnly) {
    out.push({ kind: "erc20", token: usdc, spender: getAddress(opts.venue.feeModule as string), label: "USDC for the trading fee" });
  }
  const seen = new Set<string>();
  return out.filter((a) => {
    const k = `${a.kind}:${a.spender.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ------------------------------------------------------- server-side check */

export interface LimitlessOrderRequest {
  order: SignedLimitlessOrder;
  orderType: LimitlessOrderType;
  marketSlug: string;
  postOnly?: boolean;
}

const ORDER_KEYS = new Set([
  "salt", "maker", "signer", "taker", "tokenId", "makerAmount", "takerAmount", "expiration", "nonce",
  "price", "feeRateBps", "side", "signatureType", "signature",
]);
const DIGITS = /^\d{1,78}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE = /^0x(?:[0-9a-fA-F]{2}){64,1024}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Checks a signed order from the browser and returns it normalized for Limitless (checksummed maker/signer,
 * only the documented fields). The caller then checks the maker is the signed-in user's wallet.
 */
export function parseLimitlessOrderRequest(
  input: any,
): { ok: true; value: LimitlessOrderRequest } | { ok: false; field: string; error: string } {
  const bad = (field: string, error: string) => ({ ok: false as const, field, error });
  if (!input || typeof input !== "object" || Array.isArray(input)) return bad("_", "Invalid order.");
  const allowedTop = new Set(["order", "orderType", "marketSlug", "postOnly"]);
  for (const k of Object.keys(input)) if (!allowedTop.has(k)) return bad("_", "Unknown fields are not allowed.");

  const orderType = input.orderType;
  if (orderType !== "GTC" && orderType !== "FAK" && orderType !== "FOK") return bad("orderType", "Invalid order type.");
  if (typeof input.marketSlug !== "string" || !SLUG.test(input.marketSlug)) return bad("marketSlug", "Invalid market.");
  if (input.postOnly !== undefined && typeof input.postOnly !== "boolean") return bad("postOnly", "Invalid value.");
  if (input.postOnly === true && orderType !== "GTC") return bad("postOnly", "Only limit orders can be post-only.");

  const o = input.order;
  if (!o || typeof o !== "object" || Array.isArray(o)) return bad("order", "Invalid order.");
  for (const k of Object.keys(o)) if (!ORDER_KEYS.has(k)) return bad("order", "Unknown fields are not allowed.");

  const salt = typeof o.salt === "number" && Number.isSafeInteger(o.salt) && o.salt >= 0 ? String(o.salt) : o.salt;
  if (typeof salt !== "string" || !DIGITS.test(salt)) return bad("order.salt", "Invalid salt.");
  if (typeof o.maker !== "string" || !ADDRESS.test(o.maker)) return bad("order.maker", "Invalid maker.");
  if (typeof o.signer !== "string" || !ADDRESS.test(o.signer)) return bad("order.signer", "Invalid signer.");
  if (o.maker.toLowerCase() !== o.signer.toLowerCase()) return bad("order.signer", "Signer must be the maker.");
  if (o.taker !== undefined && (typeof o.taker !== "string" || o.taker.toLowerCase() !== ZERO_ADDRESS)) {
    return bad("order.taker", "Taker must be the zero address.");
  }
  if (typeof o.tokenId !== "string" || !DIGITS.test(o.tokenId)) return bad("order.tokenId", "Invalid token.");
  if (!Number.isSafeInteger(o.makerAmount) || o.makerAmount < MIN_MAKER_AMOUNT) return bad("order.makerAmount", "This order is too small.");
  if (!Number.isSafeInteger(o.takerAmount) || o.takerAmount < 1) return bad("order.takerAmount", "Invalid amount.");
  if (o.expiration !== undefined && !(o.expiration === 0 || (typeof o.expiration === "string" && /^0+$/.test(o.expiration)))) {
    return bad("order.expiration", "Expiration must be 0.");
  }
  if (o.nonce !== 0) return bad("order.nonce", "Nonce must be 0.");
  if (!Number.isInteger(o.feeRateBps) || o.feeRateBps < 0 || o.feeRateBps > 10_000) return bad("order.feeRateBps", "Invalid fee rate.");
  if (o.side !== 0 && o.side !== 1) return bad("order.side", "Invalid side.");
  if (o.signatureType !== 0) return bad("order.signatureType", "Only wallet (EOA) signatures are supported.");
  if (typeof o.signature !== "string" || !SIGNATURE.test(o.signature)) return bad("order.signature", "Invalid signature.");

  let price: number | undefined;
  if (orderType === "FOK") {
    if (o.price !== undefined) return bad("order.price", "Market orders have no price.");
    if (o.takerAmount !== 1) return bad("order.takerAmount", "Market orders use takerAmount 1.");
  } else {
    const milli = typeof o.price === "number" ? Math.round(o.price * 1000) : NaN;
    if (!(milli >= 1 && milli <= 999) || Math.abs(o.price * 1000 - milli) > 1e-6) {
      return bad("order.price", "Price must have at most 3 decimals, between 0.001 and 0.999.");
    }
    const usdc = BigInt(o.side === 0 ? o.makerAmount : o.takerAmount);
    const contracts = BigInt(o.side === 0 ? o.takerAmount : o.makerAmount);
    if (usdc * BigInt(1000) !== BigInt(milli) * contracts) return bad("order.price", "Amounts don't match the price.");
    price = milli / 1000;
  }

  const maker = getAddress(o.maker);
  const order: SignedLimitlessOrder = {
    salt,
    maker,
    signer: maker,
    taker: ZERO_ADDRESS,
    tokenId: o.tokenId,
    makerAmount: o.makerAmount,
    takerAmount: o.takerAmount,
    expiration: "0",
    nonce: 0,
    feeRateBps: o.feeRateBps,
    side: o.side,
    signatureType: 0,
    signature: o.signature as `0x${string}`,
  };
  if (price !== undefined) order.price = price;
  const value: LimitlessOrderRequest = { order, orderType, marketSlug: input.marketSlug };
  if (input.postOnly === true) value.postOnly = true;
  return { ok: true, value };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The POST /orders body for a sub-account's signed order (EOA partner flow: ownerId = onBehalfOf = its profile). */
export function partnerOrderBody(req: LimitlessOrderRequest, profileId: number) {
  return {
    order: req.order,
    ownerId: profileId,
    onBehalfOf: profileId,
    orderType: req.orderType,
    marketSlug: req.marketSlug,
    ...(req.postOnly ? { postOnly: true } : {}),
  };
}
