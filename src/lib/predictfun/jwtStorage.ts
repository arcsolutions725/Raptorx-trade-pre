/** Browser localStorage key for Predict.fun JWT (per wallet + API host + auth signer). */

export const PREDICT_FUN_JWT_STORAGE_PREFIX = "predictfun_jwt_v2";
/** Fired on window when a Predict.fun JWT is saved or cleared, so every open list picks up a sign-in made elsewhere. */
export const PREDICT_FUN_JWT_EVENT = "predictfun:jwt";
/** "A JWT is valid for 24 hours" (dev.predict.fun/trading/authentication); used when the token carries no `exp`. */
export const PREDICT_FUN_JWT_TTL_MS = 24 * 60 * 60 * 1000;
/** Treat a token as expired this long before it really is (a click must not start with a token about to lapse). */
export const PREDICT_FUN_JWT_MARGIN_MS = 5 * 60 * 1000;

export function getPredictFunJwtStorageKey(
  chainId: number,
  authSigner: string,
  apiBase?: string
): string {
  const base = (apiBase ?? "mainnet").replace(/[^a-z0-9]/gi, "_").toLowerCase();
  return `${PREDICT_FUN_JWT_STORAGE_PREFIX}:${base}:${chainId}:${authSigner.toLowerCase()}`;
}

function decodeBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  if (typeof atob === "function") return atob(b64);
  return Buffer.from(b64, "base64").toString("binary");
}

/** The JWT's `exp` in ms, or null when it has none (or isn't a JWT). */
export function predictFunJwtExpiresAtMs(jwt: string): number | null {
  const parts = String(jwt ?? "").split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1])) as { exp?: unknown };
    const exp = Number(payload?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Whether a saved token can still be used: its own `exp`, else 24 h after it was saved; unknown age = usable. */
export function isPredictFunJwtUsable(jwt: string, savedAtMs: number | null, now = Date.now()): boolean {
  if (!jwt || jwt.trim().length < 10) return false;
  const exp = predictFunJwtExpiresAtMs(jwt.trim());
  if (exp != null) return exp - PREDICT_FUN_JWT_MARGIN_MS > now;
  if (savedAtMs != null && Number.isFinite(savedAtMs)) {
    return savedAtMs + PREDICT_FUN_JWT_TTL_MS - PREDICT_FUN_JWT_MARGIN_MS > now;
  }
  return true;
}

function notify(): void {
  try {
    window.dispatchEvent(new Event(PREDICT_FUN_JWT_EVENT));
  } catch {
    /* no window events (tests) */
  }
}

export function readPredictFunJwt(
  chainId: number,
  authSigner: string,
  apiBase?: string
): string | null {
  if (typeof window === "undefined") return null;
  try {
    const key = getPredictFunJwtStorageKey(chainId, authSigner, apiBase);
    const cached = localStorage.getItem(key)?.trim() ?? "";
    if (cached.length < 10) return null;
    const savedAt = Number(localStorage.getItem(`${key}:at`));
    if (!isPredictFunJwtUsable(cached, Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null)) {
      localStorage.removeItem(key);
      localStorage.removeItem(`${key}:at`);
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

export function writePredictFunJwt(
  chainId: number,
  authSigner: string,
  jwt: string,
  apiBase?: string
): void {
  if (typeof window === "undefined") return;
  try {
    const key = getPredictFunJwtStorageKey(chainId, authSigner, apiBase);
    localStorage.setItem(key, jwt.trim());
    localStorage.setItem(`${key}:at`, String(Date.now()));
  } catch {
    /* storage blocked: the token still works for this click */
  }
  notify();
}

export function clearPredictFunJwt(
  chainId: number,
  authSigner: string,
  apiBase?: string
): void {
  if (typeof window === "undefined") return;
  try {
    const key = getPredictFunJwtStorageKey(chainId, authSigner, apiBase);
    localStorage.removeItem(key);
    localStorage.removeItem(`${key}:at`);
  } catch {
    /* ignore */
  }
  notify();
}
