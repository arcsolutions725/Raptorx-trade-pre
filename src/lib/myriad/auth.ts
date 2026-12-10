/**
 * Myriad per-user sign-in (pure parts). Docs (builders/myriad-api-reference, "Session JWT (Sign-In With Ethereum)"):
 *   GET /auth/nonce?address=0x… → { nonce, message }   (message = an EIP-4361 "Sign-In with Ethereum" text)
 *   personal_sign(message)
 *   POST /auth/login { message, signature } → { accessToken, refreshToken, user }
 *   Authorization: Bearer <accessToken> on order endpoints; POST /auth/refresh { refreshToken } → new tokens.
 * Access tokens live ~15 min, refresh tokens ~30 days (rotated on use, "safe for the frontend to persist").
 * Bare API keys on order endpoints are the legacy path (answered with `Deprecation: true`).
 */

export const MYRIAD_ACCESS_TOKEN_DEFAULT_MS = 15 * 60_000;

export type MyriadSession = {
  /** Wallet the session trades as (lowercase). */
  address: string;
  accessToken: string;
  /** Unix ms. */
  accessExpiresAt: number;
  refreshToken: string | null;
};

const SIWE_HEAD = /^([a-z0-9-]+\.)*(myriad\.markets|myriadprotocol\.com) wants you to sign in with your Ethereum account:$/i;

/**
 * The text the wallet will sign must be Myriad's sign-in for THIS wallet (it reaches the browser through our
 * server, and a signed SIWE text is a login). Returns what is wrong, or null.
 */
export function checkMyriadSiweMessage(message: unknown, address: string): string | null {
  if (typeof message !== "string" || message.length < 40 || message.length > 2000) {
    return "Myriad sent an invalid sign-in message. Try again in a minute.";
  }
  const lines = message.split("\n");
  if (!SIWE_HEAD.test((lines[0] ?? "").trim())) {
    return "Myriad sent an invalid sign-in message. Try again in a minute.";
  }
  if ((lines[1] ?? "").trim().toLowerCase() !== address.trim().toLowerCase()) {
    return "The Myriad sign-in is for another wallet. Reload the page and try again.";
  }
  if (!/^Nonce: [A-Za-z0-9]{8,}$/m.test(message)) {
    return "Myriad sent an invalid sign-in message. Try again in a minute.";
  }
  return null;
}

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return globalThis.atob(padded);
}

/** `exp` of a JWT in unix ms, or null when it can't be read. */
export function jwtExpiryMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(parts[1])) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** /auth/login or /auth/refresh body → a session, or null when there is no access token. */
export function sessionFromAuthResponse(json: unknown, address: string, nowMs: number): MyriadSession | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  const access = o.accessToken ?? o.access_token;
  if (typeof access !== "string" || access.length < 10) return null;
  const refresh = o.refreshToken ?? o.refresh_token;
  return {
    address: address.toLowerCase(),
    accessToken: access,
    accessExpiresAt: jwtExpiryMs(access) ?? nowMs + MYRIAD_ACCESS_TOKEN_DEFAULT_MS,
    refreshToken: typeof refresh === "string" && refresh.length > 0 ? refresh : null,
  };
}

/** Usable for one more request (a minute of slack for clock skew and slow wallets). */
export function isMyriadAccessFresh(s: MyriadSession | null | undefined, nowMs: number, skewMs = 60_000): boolean {
  return !!s && s.accessExpiresAt - skewMs > nowMs;
}

/** Myriad refused the request for lack of a (valid) sign-in for this wallet. */
export function isMyriadSignInRequired(status: number, code?: string | null): boolean {
  if (status === 401) return true;
  if (status === 409 && code === "NO_WALLET_CONNECTED") return true;
  if (status === 403 && (code === "WALLET_MISMATCH" || code === "TRADER_FORBIDDEN")) return true;
  return false;
}

/** The user closed or refused the wallet window. */
export function isWalletRejection(err: unknown): boolean {
  const o = err as { code?: unknown; message?: unknown } | null;
  if (o && (o.code === 4001 || o.code === "ACTION_REJECTED")) return true;
  const msg = (o && typeof o.message === "string" ? o.message : String(err ?? "")).toLowerCase();
  return /user rejected|user denied|rejected the request|denied (message )?signature|user cancel|closed the modal|cancelled by user|canceled by user/.test(
    msg,
  );
}
