import {
  checkMyriadSiweMessage,
  isMyriadAccessFresh,
  isMyriadSignInRequired,
  isWalletRejection,
  sessionFromAuthResponse,
  type MyriadSession,
} from "@/lib/myriad/auth";

/**
 * Myriad sign-in sessions in the browser, one per wallet. A session is made inside the user's first order-book
 * click (Buy / Sell / Cancel): one wallet signature of Myriad's sign-in text, no separate set-up step.
 * After that the refresh token renews it silently for ~30 days (rotated on every use).
 *
 * Talks to our routes (/api/myriad/auth/*), which forward to Myriad. Dependencies are injected for tests.
 */

export type SignMessage = (message: string) => Promise<string>;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type MyriadSessionDeps = {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  storage: StorageLike | null;
  now: () => number;
};

export class MyriadSignInError extends Error {
  readonly userRejected: boolean;
  constructor(message: string, userRejected = false) {
    super(message);
    this.name = "MyriadSignInError";
    this.userRejected = userRejected;
  }
}

const KEY_PREFIX = "rx-myriad-session:";

export function createMyriadSessionStore(deps: MyriadSessionDeps) {
  const mem = new Map<string, MyriadSession>();
  const inflight = new Map<string, Promise<MyriadSession | null>>();

  const k = (address: string) => address.toLowerCase();

  function peek(address: string): MyriadSession | null {
    const a = k(address);
    const m = mem.get(a);
    if (m) return m;
    try {
      const raw = deps.storage?.getItem(KEY_PREFIX + a);
      if (!raw) return null;
      const s = JSON.parse(raw) as MyriadSession;
      if (s && s.address === a && typeof s.accessToken === "string" && typeof s.accessExpiresAt === "number") {
        mem.set(a, s);
        return s;
      }
    } catch {
      /* storage blocked or bad JSON */
    }
    return null;
  }

  function save(s: MyriadSession) {
    mem.set(s.address, s);
    try {
      deps.storage?.setItem(KEY_PREFIX + s.address, JSON.stringify(s));
    } catch {
      /* private window: memory only */
    }
  }

  function clear(address: string) {
    const a = k(address);
    mem.delete(a);
    try {
      deps.storage?.removeItem(KEY_PREFIX + a);
    } catch {
      /* */
    }
  }

  const refreshing = new Map<string, Promise<MyriadSession | null>>();

  /** One refresh per wallet at a time: refresh tokens rotate, so a second parallel one would be refused. */
  function refresh(address: string, refreshToken: string): Promise<MyriadSession | null> {
    const a = k(address);
    const running = refreshing.get(a);
    if (running) return running;
    const p = doRefresh(a, refreshToken).finally(() => refreshing.delete(a));
    refreshing.set(a, p);
    return p;
  }

  async function doRefresh(address: string, refreshToken: string): Promise<MyriadSession | null> {
    try {
      const res = await deps.fetch("/api/myriad/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      const json = await res.json().catch(() => null);
      const s = res.ok ? sessionFromAuthResponse(json, address, deps.now()) : null;
      if (!s) {
        // refresh tokens rotate: a refused one is dead, sign in again next time (unless a newer one was saved meanwhile)
        if ((res.status === 400 || res.status === 401 || res.status === 403) && peek(address)?.refreshToken === refreshToken) {
          clear(address);
        }
        return null;
      }
      if (!s.refreshToken) s.refreshToken = refreshToken;
      save(s);
      return s;
    } catch {
      return null;
    }
  }

  async function signIn(address: string, sign: SignMessage): Promise<MyriadSession> {
    let nonceJson: Record<string, unknown> | null = null;
    try {
      const res = await deps.fetch(`/api/myriad/auth/nonce?address=${encodeURIComponent(address)}`, { cache: "no-store" });
      nonceJson = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) throw new Error(typeof nonceJson?.error === "string" ? nonceJson.error : `HTTP ${res.status}`);
    } catch (e) {
      throw new MyriadSignInError(`Couldn't start the Myriad sign-in. Try again in a minute. (${e instanceof Error ? e.message : String(e)})`);
    }
    const message = nonceJson?.message;
    const bad = checkMyriadSiweMessage(message, address);
    if (bad) throw new MyriadSignInError(bad);

    let signature: string;
    try {
      signature = await sign(message as string);
    } catch (e) {
      if (isWalletRejection(e)) {
        throw new MyriadSignInError("You closed the Myriad sign-in. Press the button again and sign to continue.", true);
      }
      throw new MyriadSignInError(`Your wallet couldn't sign the Myriad sign-in. Try again. (${e instanceof Error ? e.message : String(e)})`);
    }

    const res = await deps.fetch("/api/myriad/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, signature }),
    });
    const json = await res.json().catch(() => null);
    const s = res.ok ? sessionFromAuthResponse(json, address, deps.now()) : null;
    if (!s) {
      const why = json && typeof (json as { error?: unknown }).error === "string" ? (json as { error: string }).error : `HTTP ${res.status}`;
      throw new MyriadSignInError(`Myriad didn't accept the sign-in. Try again in a minute. (${why})`);
    }
    save(s);
    return s;
  }

  /**
   * A usable session for `address`: the stored one, else a silent refresh, else (only when `sign` is given)
   * a new sign-in. `fresh: true` skips the stored access token (Myriad just refused it).
   * Throws MyriadSignInError only from an interactive sign-in.
   */
  function get(address: string, opts: { sign?: SignMessage; fresh?: boolean } = {}): Promise<MyriadSession | null> {
    const a = k(address);
    const flightKey = `${a}|${opts.sign ? "i" : "s"}|${opts.fresh ? "f" : ""}`;
    const running = inflight.get(flightKey);
    if (running) return running;
    const p = (async () => {
      const cur = peek(a);
      if (!opts.fresh && isMyriadAccessFresh(cur, deps.now())) return cur;
      if (cur?.refreshToken) {
        const r = await refresh(a, cur.refreshToken);
        if (r && (!opts.fresh || r.accessToken !== cur.accessToken)) return r;
      }
      if (!opts.sign) return null;
      return signIn(address, opts.sign);
    })().finally(() => inflight.delete(flightKey));
    inflight.set(flightKey, p);
    return p;
  }

  /**
   * fetch() to one of our order routes with the user's Myriad session. If Myriad refuses the session
   * (expired / revoked), it renews it (silently, or with one signature when `sign` is given) and retries once.
   * With no session and no `sign`, the request goes without one (the legacy path).
   */
  async function authedFetch(
    address: string,
    url: string,
    init: RequestInit,
    opts: { sign?: SignMessage } = {},
  ): Promise<Response> {
    const send = (s: MyriadSession | null) => {
      const headers = new Headers(init.headers);
      if (s) headers.set("Authorization", `Bearer ${s.accessToken}`);
      return deps.fetch(url, { ...init, headers });
    };
    const first = await get(address, opts);
    const res = await send(first);
    if (res.ok) return res;
    let code: string | null = null;
    try {
      const j = (await res.clone().json()) as { code?: unknown };
      code = typeof j.code === "string" ? j.code : null;
    } catch {
      /* not JSON */
    }
    if (!isMyriadSignInRequired(res.status, code)) return res;
    if (!first && !opts.sign) return res;
    const again = await get(address, { ...opts, fresh: true });
    if (!again || (first && again.accessToken === first.accessToken)) return res;
    return send(again);
  }

  return { get, peek, clear, authedFetch };
}

export type MyriadSessionStore = ReturnType<typeof createMyriadSessionStore>;

let browserStore: MyriadSessionStore | null = null;

/** The app's store (browser only). */
export function myriadSessions(): MyriadSessionStore {
  if (!browserStore) {
    let storage: StorageLike | null = null;
    try {
      storage = typeof window !== "undefined" ? window.localStorage : null;
    } catch {
      storage = null;
    }
    browserStore = createMyriadSessionStore({
      fetch: (input, init) => fetch(input, init),
      storage,
      now: () => Date.now(),
    });
  }
  return browserStore;
}
