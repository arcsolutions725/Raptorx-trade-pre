/**
 * Preserve navigation context when Phantom Connect leaves the page
 * (extension popup stays on-page; deeplink/OAuth navigates away).
 *
 * localStorage, NOT sessionStorage. sessionStorage is scoped to a single tab, and
 * the Phantom app hands its response back to the OS, which opens it in a BRAND NEW
 * tab — one with a fresh, empty sessionStorage. So a flag written before the
 * hand-off could never be read after it. localStorage is shared across tabs on the
 * origin, so it survives the hop.
 */

const RETURN_TO_KEY = "phantom_return_to";

function isSafeRelativePath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("://");
}

/** Call right before opening Phantom to sign in. */
export function savePhantomReturnContext(opts?: { path?: string }): void {
  if (typeof window === "undefined") return;
  const path =
    opts?.path ??
    `${window.location.pathname}${window.location.search}${window.location.hash}`;
  try {
    if (isSafeRelativePath(path)) {
      localStorage.setItem(RETURN_TO_KEY, path);
    }
  } catch {
    /* private mode / quota */
  }
}

/** Read + clear return path. Falls back to `/` if missing/unsafe. */
export function consumePhantomReturnUrl(fallback = "/"): string {
  if (typeof window === "undefined") return fallback;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(RETURN_TO_KEY);
    localStorage.removeItem(RETURN_TO_KEY);
  } catch {
    return fallback;
  }
  if (!raw || !isSafeRelativePath(raw)) return fallback;
  if (raw.startsWith("/auth/callback")) return fallback;
  return raw;
}

/** Remember Phantom as the wallet to reconnect after a deeplink return. */
export function preferLifiPhantomWallet(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("walletName", JSON.stringify("Phantom"));
  } catch {
    /* ignore quota / private mode */
  }
}
