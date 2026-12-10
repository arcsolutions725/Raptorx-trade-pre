/**
 * SERVER ONLY. Limitless Programmatic API (partner) calls, signed with our scoped HMAC token.
 * Never import this from client code: it reads the token secret.
 *
 * Env (set on Vercel by the owner once Limitless enables partner access):
 *   LIMITLESS_API_TOKEN_ID      the token id from POST /auth/api-tokens/derive
 *   LIMITLESS_API_TOKEN_SECRET  its secret (base64, shown once)
 * Scopes needed: trading (orders, cancel), account_creation (sub-accounts), delegated_signing (cancel and
 * order reads on behalf of a sub-account; we never send unsigned orders).
 *
 * Sub-accounts (EOA mode, developers/programmatic-api): one per user wallet, created on the wallet's first trade
 * with the wallet's signature over Limitless's signing message. The wallet -> profileId mapping is read back from
 * GET /profiles/partner-accounts?account= (no table of our own), cached here per server instance.
 */
import { getAddress } from "viem";
import { getPrivyClient } from "@/lib/auth/privy";
import { ApiError, describeError, NO_STORE } from "@/lib/http/apiError";
import { embeddedEthereumWallets, externalEthereumWallets } from "@/lib/trading/wallets";
import { limitlessHmacHeaders } from "./hmac";
import { parseLimitlessError } from "./errors";
import type { LimitlessErrorBody, LimitlessErrorCode } from "./contract";
import { NextResponse } from "next/server";

export const LIMITLESS_API = "https://api.limitless.exchange";

/* ------------------------------------------------------------- credentials */

let warnedBadSecret = false;

export function limitlessPartnerCredentials(): { tokenId: string; secret: string } | null {
  const tokenId = process.env.LIMITLESS_API_TOKEN_ID?.trim();
  const secret = process.env.LIMITLESS_API_TOKEN_SECRET?.trim();
  if (!tokenId || !secret) return null;
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(secret) || Buffer.from(secret, "base64").length < 16) {
    if (!warnedBadSecret) {
      warnedBadSecret = true;
      console.error("[limitless] LIMITLESS_API_TOKEN_SECRET is not the base64 secret from the token derive; trading stays off");
    }
    return null;
  }
  return { tokenId, secret };
}

export const isLimitlessTradingConfigured = () => limitlessPartnerCredentials() !== null;

/* ------------------------------------------------------------------ errors */

/** An error with one of our Limitless codes (contract.ts), shown to the user as is. */
export class LimitlessApiError extends Error {
  readonly status: number;
  readonly code: LimitlessErrorCode;
  readonly extra: { expectedFeeRateBps?: number };

  constructor(status: number, code: LimitlessErrorCode, message: string, extra: { expectedFeeRateBps?: number } = {}) {
    super(message);
    this.name = "LimitlessApiError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notConfigured = () =>
  new LimitlessApiError(503, "NOT_CONFIGURED", "Limitless trading opens soon.");

/** Runs a route handler: LimitlessApiError / ApiError -> { error, code }, anything else -> a logged 500. */
export async function limitlessHandle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LimitlessApiError) {
      const body: LimitlessErrorBody = { error: err.message, code: err.code, ...err.extra };
      return NextResponse.json(body, { status: err.status, headers: NO_STORE });
    }
    if (err instanceof ApiError) {
      const headers: Record<string, string> = { ...NO_STORE };
      if (err.retryAfter) headers["Retry-After"] = String(err.retryAfter);
      return NextResponse.json({ error: err.message, code: err.code } satisfies LimitlessErrorBody, { status: err.status, headers });
    }
    console.error("[limitless] unexpected error:", describeError(err));
    return NextResponse.json(
      { error: "Something went wrong. Please try again.", code: "INTERNAL" } satisfies LimitlessErrorBody,
      { status: 500, headers: NO_STORE },
    );
  }
}

/* ------------------------------------------------------------------ fetch */

export interface PartnerResponse {
  status: number;
  ok: boolean;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  json: any;
}

/**
 * One HMAC-signed call. `path` includes the query string (it is signed as is). Headers are never logged.
 */
export async function limitlessPartnerFetch(
  method: "GET" | "POST" | "DELETE" | "PUT",
  path: string,
  opts: {
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
    /** Return a 401 to the caller instead of treating it as a bad partner token. */
    keep401?: boolean;
  } = {},
): Promise<PartnerResponse> {
  const creds = limitlessPartnerCredentials();
  if (!creds) throw notConfigured();
  const bodyText = opts.body === undefined ? "" : JSON.stringify(opts.body);
  const auth = limitlessHmacHeaders({ tokenId: creds.tokenId, secret: creds.secret, method, path, body: bodyText });
  let res: Response;
  try {
    res = await fetch(`${LIMITLESS_API}${path}`, {
      method,
      headers: {
        accept: "application/json",
        ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
        ...opts.headers,
        ...auth,
      },
      body: opts.body === undefined ? undefined : bodyText,
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
    });
  } catch (err) {
    console.warn("[limitless] request failed:", method, path.split("?")[0], describeError(err));
    throw new LimitlessApiError(503, "UPSTREAM_UNAVAILABLE", "Limitless isn't responding. Try again in a moment.");
  }
  const text = await res.text().catch(() => "");
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { message: text.slice(0, 300) };
  }
  if (res.status === 401 && !opts.keep401) {
    // our token is wrong, expired or revoked: an owner problem, not the user's
    console.error("[limitless] partner token rejected (401) on", method, path.split("?")[0]);
    throw new LimitlessApiError(503, "UPSTREAM_UNAVAILABLE", "Limitless trading isn't available right now. Try again later.");
  }
  return { status: res.status, ok: res.ok, json };
}

/** A failed partner call -> the error to throw (FEE_RATE_MISMATCH and maintenance keep their codes). */
export function upstreamError(res: PartnerResponse, what: string): LimitlessApiError {
  const parsed = parseLimitlessError(res.status, res.json);
  if (parsed.code === "FEE_RATE_MISMATCH") {
    return new LimitlessApiError(409, "FEE_RATE_MISMATCH", parsed.message, { expectedFeeRateBps: parsed.expectedFeeRateBps });
  }
  if (parsed.code === "TRADING_PAUSED") return new LimitlessApiError(425, "TRADING_PAUSED", parsed.message);
  if (res.status === 403) {
    console.error(`[limitless] ${what}: 403 (token scope or sub-account ownership)`);
    return new LimitlessApiError(403, "FORBIDDEN", "Limitless didn't allow this for your account.");
  }
  if (res.status >= 500 || res.status === 429) {
    console.warn(`[limitless] ${what}: ${res.status}`);
    return new LimitlessApiError(502, "UPSTREAM_UNAVAILABLE", parsed.message);
  }
  return new LimitlessApiError(res.status === 404 ? 404 : 400, "REJECTED", parsed.message);
}

/* --------------------------------------------------------- wallet ownership */

const WALLETS_TTL_MS = 60_000;
const walletCache = new Map<string, { at: number; addresses: Set<string> }>();

async function privyEvmAddresses(privyId: string): Promise<Set<string>> {
  try {
    const user = await getPrivyClient().getUserById(privyId);
    const list = [
      ...embeddedEthereumWallets(user.linkedAccounts).map((w) => w.address),
      ...externalEthereumWallets(user.linkedAccounts).map((w) => w.address),
    ];
    const set = new Set(list.map((a) => a.toLowerCase()));
    if (walletCache.size > 10_000) walletCache.clear();
    walletCache.set(privyId, { at: Date.now(), addresses: set });
    return set;
  } catch (err) {
    console.error("[limitless] Privy getUserById failed:", describeError(err));
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Wallet service is temporarily unavailable.");
  }
}

/**
 * The address, checksummed, when it is one of the signed-in user's Ethereum wallets in Privy (embedded or
 * linked: linking needs the wallet's signature). Otherwise 403. The list comes from Privy, never the browser.
 */
export async function requireUserWallet(privyId: string, address: unknown): Promise<`0x${string}`> {
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new ApiError(400, "VALIDATION_FAILED", "Invalid wallet address.", { address: "Must be a 0x address" });
  }
  const a = address.toLowerCase();
  const hit = walletCache.get(privyId);
  const fresh = hit && Date.now() - hit.at < WALLETS_TTL_MS;
  if (!(fresh && hit.addresses.has(a)) && !(await privyEvmAddresses(privyId)).has(a)) {
    throw new ApiError(403, "FORBIDDEN", "That wallet isn't linked to your account.");
  }
  return getAddress(a);
}

/* ------------------------------------------------------------- sub-accounts */

const profileCache = new Map<string, number>();
/** Wallets that already have their own Limitless profile (409 and not ours), with when we learned it. */
const takenCache = new Map<string, number>();
const TAKEN_TTL_MS = 10 * 60_000;

/** Our sub-account's profile id for this wallet, or null when it has none under our partner account. */
export async function findSubAccount(address: `0x${string}`, opts: { fresh?: boolean } = {}): Promise<number | null> {
  const key = address.toLowerCase();
  if (!opts.fresh) {
    const hit = profileCache.get(key);
    if (hit) return hit;
  }
  const res = await limitlessPartnerFetch("GET", `/profiles/partner-accounts?account=${address}`);
  if (!res.ok) throw upstreamError(res, "partner-accounts lookup");
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const rows: any[] = Array.isArray(res.json?.data) ? res.json.data : [];
  const row = rows.find((r) => typeof r?.account === "string" && r.account.toLowerCase() === key);
  const id = Number(row?.profileId);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (profileCache.size > 50_000) profileCache.clear();
  profileCache.set(key, id);
  takenCache.delete(key);
  return id;
}

export function isKnownTaken(address: string): boolean {
  const at = takenCache.get(address.toLowerCase());
  return !!at && Date.now() - at < TAKEN_TTL_MS;
}

/** The plain text Limitless asks the wallet to sign (public GET /auth/signing-message). */
export async function fetchSigningMessage(): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${LIMITLESS_API}/auth/signing-message`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    console.warn("[limitless] signing-message failed:", describeError(err));
    throw new LimitlessApiError(503, "UPSTREAM_UNAVAILABLE", "Limitless isn't responding. Try again in a moment.");
  }
  if (!res.ok) throw new LimitlessApiError(502, "UPSTREAM_UNAVAILABLE", "Limitless isn't responding. Try again in a moment.");
  let text = (await res.text()).trim();
  // documented as a string; tolerate a JSON-encoded one
  if (text.startsWith('"')) {
    try {
      text = JSON.parse(text);
    } catch {
      /* keep as is */
    }
  }
  if (!text || text.length > 2000) throw new LimitlessApiError(502, "UPSTREAM_UNAVAILABLE", "Limitless isn't responding. Try again in a moment.");
  return text;
}

/**
 * Creates the wallet's sub-account (EOA mode): x-account (checksummed), x-signing-message (hex of the UTF-8
 * message), x-signature (the wallet's personal_sign). 409 = the wallet already has a profile: ours (recover it)
 * or its own (then it can't trade through us).
 */
export async function createSubAccount(
  address: `0x${string}`,
  signingMessageHex: string,
  signature: string,
): Promise<{ status: "ready"; profileId: number } | { status: "taken" }> {
  const res = await limitlessPartnerFetch("POST", "/profiles/partner-accounts", {
    body: {},
    headers: { "x-account": address, "x-signing-message": signingMessageHex, "x-signature": signature },
    // here a 401 can be the wallet signature (the lookup just before already proved our token works)
    keep401: true,
  });
  const key = address.toLowerCase();
  if (res.ok) {
    const id = Number(res.json?.profileId);
    if (Number.isInteger(id) && id > 0) {
      profileCache.set(key, id);
      takenCache.delete(key);
      return { status: "ready", profileId: id };
    }
    const again = await findSubAccount(address, { fresh: true });
    if (again) return { status: "ready", profileId: again };
    throw new LimitlessApiError(502, "UPSTREAM_UNAVAILABLE", "Limitless didn't confirm your account. Try again.");
  }
  if (res.status === 409) {
    const ours = await findSubAccount(address, { fresh: true });
    if (ours) return { status: "ready", profileId: ours };
    takenCache.set(key, Date.now());
    return { status: "taken" };
  }
  if (res.status === 401) {
    console.warn("[limitless] partner-accounts create: 401");
    throw new LimitlessApiError(400, "REJECTED", "Limitless couldn't verify your wallet signature. Try again.");
  }
  throw upstreamError(res, "partner-accounts create");
}

export const takenError = () =>
  new LimitlessApiError(
    409,
    "ACCOUNT_TAKEN",
    "This wallet already has its own Limitless account, so it can't trade here yet. Use it on limitless.exchange.",
  );

/** The wallet's sub-account, or 409 NEEDS_ACCOUNT / ACCOUNT_TAKEN. */
export async function requireSubAccount(address: `0x${string}`): Promise<number> {
  const id = await findSubAccount(address);
  if (id) return id;
  if (isKnownTaken(address)) throw takenError();
  throw new LimitlessApiError(409, "NEEDS_ACCOUNT", "Confirm your wallet to start trading on Limitless.");
}
