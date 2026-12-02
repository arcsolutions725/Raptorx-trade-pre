/**
 * Privy webhooks: checks the signature and turns an event into a security
 * event. Pure (no I/O), so it is unit-tested.
 *
 * Privy signs with the Svix scheme: base64(HMAC-SHA256(secret, "<id>.<timestamp>.<body>"))
 * over the body exactly as received (so the raw text is checked, not re-encoded
 * JSON). https://docs.privy.io/user-management/users/webhooks/handling-events
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** Older or newer messages are refused, so a captured one can't be replayed later. */
const TOLERANCE_S = 5 * 60;

export interface WebhookHeaders {
  id: string;
  timestamp: string;
  signature: string;
}

export function readWebhookHeaders(get: (name: string) => string | null): WebhookHeaders | null {
  const id = get("svix-id");
  const timestamp = get("svix-timestamp");
  const signature = get("svix-signature");
  return id && timestamp && signature ? { id, timestamp, signature } : null;
}

export function verifyWebhook(secret: string, headers: WebhookHeaders, body: string, nowMs = Date.now()): boolean {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(headers.id) || !/^[0-9]{1,12}$/.test(headers.timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(headers.timestamp)) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.trim().replace(/^whsec_/, ""), "base64");
  if (key.length < 16) return false; // not a real signing secret
  const want = createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${body}`).digest();
  // Several signatures may be sent while the secret is being rotated.
  return headers.signature.split(" ").some((part) => {
    const [version, sig] = part.split(",", 2);
    if (version !== "v1" || !sig) return false;
    const given = Buffer.from(sig, "base64");
    return given.length === want.length && timingSafeEqual(given, want);
  });
}

/** Events worth keeping: who can control the account and its wallets. */
const SECURITY_EVENTS = new Set([
  "wallet.private_key_export",
  "wallet.seed_phrase_export",
  "wallet.recovery_setup",
  "wallet.recovered",
  "user.wallet_created",
  "user.linked_account",
  "user.unlinked_account",
  "user.updated_account",
  "user.transferred_account",
  "mfa.enabled",
  "mfa.disabled",
]);

export interface PrivySecurityEvent {
  /** e.g. "privy:wallet.private_key_export" */
  type: string;
  privyId: string | null;
  /** A wallet address, never an email or phone number. */
  address: string | null;
  /** The user's list of wallets may have changed. */
  walletsChanged: boolean;
}

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const privyId = (v: unknown): string | null => (typeof v === "string" && /^did:privy:[a-z0-9]{1,64}$/i.test(v) ? v : null);
const walletAddress = (v: unknown): string | null =>
  typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)
    ? v.toLowerCase()
    : typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) // Solana: case matters
      ? v
      : null;

/** The security event in a verified payload, or null when it isn't one we keep. */
export function toSecurityEvent(payload: unknown): PrivySecurityEvent | null {
  const p = asObject(payload);
  if (typeof p.type !== "string" || !SECURITY_EVENTS.has(p.type)) return null;
  const account = asObject(p.account);
  const wallet = asObject(p.wallet);
  const accountType = String(account.type ?? "");
  return {
    type: `privy:${p.type}`,
    privyId: privyId(p.user_id) ?? privyId(asObject(p.user).id) ?? privyId(asObject(p.to_user ?? p.toUser).id),
    address:
      walletAddress(p.wallet_address) ??
      walletAddress(wallet.address) ??
      (accountType === "wallet" || accountType === "smart_wallet" ? walletAddress(account.address) : null),
    walletsChanged: p.type === "user.wallet_created" || (p.type.startsWith("user.") && p.type.endsWith("_account")),
  };
}
