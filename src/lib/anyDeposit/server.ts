/**
 * Any-coin deposits, server side: settings, and the calls to Alchemy
 * (balances on the origin networks) and Relay (quotes, status). Server only:
 * it reads secrets.
 *
 * Settings (README "Any-coin deposits"):
 *   ALCHEMY_API_KEY        balances on the other networks (or an Alchemy BASE_RPC_URL's key)
 *   DEPOSIT_FEE_RECIPIENT  the wallet the $2 + 0.1% fee accrues to (claimed in Relay's dashboard)
 *   RELAY_API_KEY          Relay quotes (/quote/v3). Without it the old keyless /quote is used,
 *                          which Relay throttles since 2026-12-11 (tighter from 2027-01-09) and
 *                          turns off on 2027-02-23.
 * The feature is off until the first two are set.
 */
import { createPublicClient, fallback, getAddress, http, isAddress, type Hex, type PublicClient } from "viem";
import { baseRpcUrl } from "@/lib/trading/config";
import { describeError } from "@/lib/http/apiError";
import type { Address } from "@/lib/contracts/trading";
import { DEST_CHAIN_ID, NATIVE_TOKEN, ORIGIN_CHAINS, originChain } from "./chains";
import { coinsFromAlchemy, type FoundCoin } from "./holdings";
import type { RelayExpect } from "./relayQuote";

if (typeof window !== "undefined") {
  throw new Error("src/lib/anyDeposit/server.ts is server-only");
}

/* ---------------- settings ---------------- */

export function alchemyKey(): string | null {
  const k = process.env.ALCHEMY_API_KEY?.trim();
  if (k && /^[A-Za-z0-9_-]{8,128}$/.test(k)) return k;
  // the Base RPC is often an Alchemy URL: https://base-mainnet.g.alchemy.com/v2/<key>
  try {
    const u = new URL(baseRpcUrl());
    const m = /^\/v2\/([A-Za-z0-9_-]{8,128})\/?$/.exec(u.pathname);
    if (u.protocol === "https:" && /(^|\.)alchemy\.com$/.test(u.hostname) && m) return m[1];
  } catch {
    /* not a URL */
  }
  return null;
}

let feeWarned = false;
export function depositFeeRecipient(): Address | null {
  const r = process.env.DEPOSIT_FEE_RECIPIENT?.trim() ?? "";
  if (isAddress(r, { strict: false })) return getAddress(r);
  if (r && !feeWarned) {
    console.warn("[any-deposit] DEPOSIT_FEE_RECIPIENT is not a 0x address: any-coin deposits are off");
    feeWarned = true;
  }
  return null;
}

/** On when the balances can be read and the fee has somewhere to go. */
export function anyDepositConfigured(): boolean {
  return !!alchemyKey() && !!depositFeeRecipient();
}

/* ---------------- fetch with a timeout ---------------- */

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- Alchemy: coins on the origin networks ---------------- */

const ALCHEMY = "https://api.g.alchemy.com/data/v1";
/** "Maximum 5 networks per address" per request. */
const NETWORKS_PER_CALL = 5;
const MAX_PAGES = 4;

export interface WalletScan {
  coins: FoundCoin[];
  nativeBalances: Map<number, bigint>;
  /** Network names (as shown) that couldn't be read this time. */
  unread: string[];
}

async function scanNetworks(key: string, wallet: string, networks: string[]): Promise<WalletScan> {
  const out: WalletScan = { coins: [], nativeBalances: new Map(), unread: [] };
  let pageKey: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    let r: { status: number; json: unknown };
    try {
      r = await fetchJson(
        `${ALCHEMY}/${key}/assets/tokens/by-address`,
        {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            addresses: [{ address: wallet, networks }],
            withMetadata: true,
            withPrices: true,
            includeNativeTokens: true,
            includeErc20Tokens: true,
            ...(pageKey ? { pageKey } : {}),
          }),
        },
        12_000,
      );
    } catch (err) {
      console.warn("[any-deposit] Alchemy call failed:", describeError(err));
      r = { status: 0, json: null };
    }
    if (r.status === 400 && networks.length > 1 && page === 0) {
      // one network Alchemy doesn't take must not hide the others
      const each = await Promise.all(networks.map((n) => scanNetworks(key, wallet, [n])));
      return mergeScans(each);
    }
    if (r.status !== 200) {
      if (r.status !== 0) console.warn(`[any-deposit] Alchemy ${r.status} for ${networks.join(",")}`);
      out.unread.push(...networks);
      return out;
    }
    const parsed = coinsFromAlchemy(r.json);
    out.coins.push(...parsed.coins);
    for (const [k, v] of parsed.nativeBalances) out.nativeBalances.set(k, v);
    out.unread.push(...parsed.failedNetworks);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const next = (r.json as any)?.data?.pageKey;
    if (typeof next !== "string" || !next) break;
    pageKey = next;
  }
  return out;
}

function mergeScans(scans: WalletScan[]): WalletScan {
  const out: WalletScan = { coins: [], nativeBalances: new Map(), unread: [] };
  for (const s of scans) {
    out.coins.push(...s.coins);
    for (const [k, v] of s.nativeBalances) out.nativeBalances.set(k, v);
    out.unread.push(...s.unread);
  }
  return out;
}

const SCAN_TTL_MS = 20_000;
const scanCache = new Map<string, { at: number; scan: Promise<WalletScan> }>();

/** Every coin at `wallet` on the origin networks. Cached 20 s per wallet (one Alchemy read serves every tab). */
export function scanWallet(wallet: string): Promise<WalletScan> {
  const key = alchemyKey();
  if (!key) return Promise.resolve({ coins: [], nativeBalances: new Map(), unread: [] });
  const w = wallet.toLowerCase();
  const hit = scanCache.get(w);
  if (hit && Date.now() - hit.at < SCAN_TTL_MS) return hit.scan;

  const slugs = ORIGIN_CHAINS.map((c) => c.alchemy);
  const groups: string[][] = [];
  for (let i = 0; i < slugs.length; i += NETWORKS_PER_CALL) groups.push(slugs.slice(i, i + NETWORKS_PER_CALL));
  const scan = Promise.all(groups.map((g) => scanNetworks(key, w, g))).then((parts) => {
    const merged = mergeScans(parts);
    const names = new Map(ORIGIN_CHAINS.map((c) => [c.alchemy, c.name]));
    merged.unread = [...new Set(merged.unread.map((n) => names.get(n) ?? n))];
    return merged;
  });
  scanCache.set(w, { at: Date.now(), scan });
  if (scanCache.size > 5_000) {
    for (const [k, v] of scanCache) if (Date.now() - v.at >= SCAN_TTL_MS) scanCache.delete(k);
  }
  scan.catch(() => scanCache.delete(w));
  return scan;
}

/** Forget a wallet's cached balances (after a conversion changed them). */
export function forgetScan(wallet: string): void {
  scanCache.delete(wallet.toLowerCase());
}

/* ---------------- deposit transactions ---------------- */

const txClients = new Map<number, PublicClient>();

/**
 * True when the deposit transaction is mined and failed (it never reached Relay, so Relay's status stays
 * "waiting" and the conversion would show "Converting" for hours). False when it succeeded, isn't mined
 * yet, or can't be read.
 */
export async function depositTxReverted(chainId: number, hash: string): Promise<boolean> {
  const chain = originChain(chainId);
  if (!chain || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return false;
  let client = txClients.get(chainId);
  if (!client) {
    client = createPublicClient({ chain: chain.viem, transport: fallback(chain.rpcs.map((u) => http(u, { timeout: 8_000 }))) }) as PublicClient;
    txClients.set(chainId, client);
  }
  try {
    const r = await client.getTransactionReceipt({ hash: hash as Hex });
    return r.status === "reverted";
  } catch {
    return false;
  }
}

/* ---------------- Relay ---------------- */

const RELAY = "https://api.relay.link";

let v1Warned = false;
function relayKey(): string | null {
  const k = process.env.RELAY_API_KEY?.trim();
  if (k) return k;
  if (!v1Warned) {
    console.warn("[any-deposit] RELAY_API_KEY is not set: using Relay's old /quote, which stops working on 2027-02-23");
    v1Warned = true;
  }
  return null;
}

function relayHeaders(key: string | null): Record<string, string> {
  return { "content-type": "application/json", accept: "application/json", ...(key ? { "x-api-key": key } : {}) };
}

/** The quote request: sell exactly `amount` for ETH on Base, to the same wallet; refunds go back to it too. */
export function relayQuoteBody(want: RelayExpect, fee?: { recipient: string; bps: string }) {
  return {
    user: want.wallet,
    recipient: want.wallet,
    refundTo: want.wallet,
    originChainId: want.chainId,
    destinationChainId: DEST_CHAIN_ID,
    originCurrency: want.token ?? NATIVE_TOKEN,
    destinationCurrency: NATIVE_TOKEN,
    amount: want.amount,
    tradeType: "EXACT_INPUT",
    ...(fee ? { appFees: [{ recipient: fee.recipient, fee: fee.bps }] } : {}),
  };
}

/** POST a quote. status 0: Relay unreachable. */
export async function relayQuote(body: ReturnType<typeof relayQuoteBody>): Promise<{ status: number; json: unknown }> {
  const key = relayKey();
  try {
    return await fetchJson(`${RELAY}${key ? "/quote/v3" : "/quote"}`, { method: "POST", headers: relayHeaders(key), body: JSON.stringify(body) }, 20_000);
  } catch (err) {
    console.warn("[any-deposit] Relay quote failed:", describeError(err));
    return { status: 0, json: null };
  }
}

/** GET /intents/status/v3 (no key needed). null when Relay can't be reached. */
export async function relayStatus(requestId: string): Promise<unknown | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(requestId)) return null;
  try {
    const r = await fetchJson(
      `${RELAY}/intents/status/v3?requestId=${requestId}`,
      { method: "GET", headers: relayHeaders(process.env.RELAY_API_KEY?.trim() || null) },
      10_000,
    );
    return r.status === 200 ? r.json : null;
  } catch (err) {
    console.warn("[any-deposit] Relay status failed:", describeError(err));
    return null;
  }
}
