"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useLinkWithOAuth, useLoginWithOAuth } from "@privy-io/react-auth";
import { showErrorNotification } from "@/components/ui/notification";

type XLogin = {
  /** Log in (or sign up) with X. The browser goes to X and comes back to this page signed in. */
  loginWithX: () => Promise<void>;
  /** Add X to the signed-in account (profile "Connect X"). Same round trip. */
  linkX: () => Promise<void>;
  busy: boolean;
};

const XLoginContext = createContext<XLogin | null>(null);

/** Which X flow was started, kept across the trip to X and back (the page reloads), for the error's title. */
const FLOW_KEY = "rx:x-oauth-flow";
type Flow = "login" | "link";
function rememberFlow(flow: Flow) {
  try {
    window.sessionStorage.setItem(FLOW_KEY, flow);
  } catch {
    /* storage blocked: the title falls back to "Log in with X" */
  }
}
function startedFlow(): Flow {
  try {
    return window.sessionStorage.getItem(FLOW_KEY) === "link" ? "link" : "login";
  } catch {
    return "login";
  }
}

const errorText = (e: unknown) => String((e as Error)?.message ?? e ?? "");
const cancelled = (e: unknown) => /denied|exited|cancel|closed/i.test(errorText(e));

function failText(e: unknown): string {
  const msg = errorText(e);
  if (/not allowed|not enabled|disabled|disallowed/i.test(msg)) return "Logging in with X isn't switched on yet.";
  if (/already linked|already exists|in use|linked to another/i.test(msg)) {
    return "That X account is already used by another RaptorX account.";
  }
  return "X didn't finish the sign-in. Try again.";
}

/**
 * "Continue with X" and "Connect X" through Privy's headless OAuth (provider "twitter"). Mounted once at the app
 * root (PrivyProvider): X sends the browser back to the page it came from, and Privy completes the login or link
 * there only while these hooks are mounted, so they can't live inside a popup that may be closed by then.
 * The embedded Base (EVM) and Solana wallets are created after an X login exactly as after any other login
 * (PrivyProvider embeddedWallets createOnLogin), and the X handle, picture and followers are copied into the
 * RaptorX account by POST /api/user/x (Header).
 *
 * Privy keeps ONE OAuth state for both hooks, so a failed login also shows up on the link hook: errors are
 * reported once, from that shared state, titled by the flow that was started.
 */
export function XLoginProvider({ children }: { children: ReactNode }) {
  const login = useLoginWithOAuth({
    onError: (e) => console.warn("[x] Privy login with X failed:", e),
  });
  const link = useLinkWithOAuth();

  const failure = login.state.status === "error" ? login.state.error : link.state.status === "error" ? link.state.error : null;
  const reported = useRef<unknown>(null);
  useEffect(() => {
    if (!failure || reported.current === failure) return;
    reported.current = failure;
    // Privy's own words, for whoever looks at the console (e.g. X not switched on in the Privy dashboard)
    console.warn("[x] Privy OAuth error:", errorText(failure), failure);
    if (!cancelled(failure)) {
      showErrorNotification(startedFlow() === "link" ? "Connect X" : "Log in with X", failText(failure));
    }
  }, [failure]);

  const { initOAuth: startLogin } = login;
  const { initOAuth: startLink } = link;
  const loginWithX = useCallback(() => {
    rememberFlow("login");
    return startLogin({ provider: "twitter" });
  }, [startLogin]);
  const linkX = useCallback(() => {
    rememberFlow("link");
    return startLink({ provider: "twitter" });
  }, [startLink]);
  const busy = login.loading || link.loading;

  const value = useMemo(() => ({ loginWithX, linkX, busy }), [loginWithX, linkX, busy]);
  return <XLoginContext.Provider value={value}>{children}</XLoginContext.Provider>;
}

/** Null outside XLoginProvider (then the X buttons are hidden). */
export function useXLogin(): XLogin | null {
  return useContext(XLoginContext);
}
