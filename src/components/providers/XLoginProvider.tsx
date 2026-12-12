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

const cancelled = (e: unknown) => /denied|exited|cancel|closed/i.test(String((e as Error)?.message ?? e ?? ""));

function failText(e: unknown): string {
  const msg = String((e as Error)?.message ?? e ?? "");
  if (/not allowed|not enabled|disabled/i.test(msg)) return "Logging in with X isn't switched on yet.";
  if (/already linked|already exists|in use/i.test(msg)) return "That X account is already used by another RaptorX account.";
  return "X didn't finish the sign-in. Try again.";
}

/**
 * "Continue with X" and "Connect X" through Privy's headless OAuth (provider "twitter"). Mounted once at the app
 * root (PrivyProvider): X sends the browser back to the page it came from, and Privy completes the login or link
 * there only while these hooks are mounted, so they can't live inside a popup that may be closed by then.
 * The embedded Base (EVM) and Solana wallets are created after an X login exactly as after any other login
 * (PrivyProvider embeddedWallets createOnLogin), and the X handle, picture and followers are copied into the
 * RaptorX account by POST /api/user/x (Header).
 */
export function XLoginProvider({ children }: { children: ReactNode }) {
  const login = useLoginWithOAuth({
    onError: (e) => {
      if (!cancelled(e)) showErrorNotification("Log in with X", failText(e));
    },
  });
  const link = useLinkWithOAuth();

  // the link hook has no callbacks: report a failed return from X once
  const linkError = link.state.status === "error" ? link.state.error : null;
  const reported = useRef<unknown>(null);
  useEffect(() => {
    if (linkError && reported.current !== linkError) {
      reported.current = linkError;
      if (!cancelled(linkError)) showErrorNotification("Connect X", failText(linkError));
    }
  }, [linkError]);

  const { initOAuth: startLogin } = login;
  const { initOAuth: startLink } = link;
  const loginWithX = useCallback(() => startLogin({ provider: "twitter" }), [startLogin]);
  const linkX = useCallback(() => startLink({ provider: "twitter" }), [startLink]);
  const busy = login.loading || link.loading;

  const value = useMemo(() => ({ loginWithX, linkX, busy }), [loginWithX, linkX, busy]);
  return <XLoginContext.Provider value={value}>{children}</XLoginContext.Provider>;
}

/** Null outside XLoginProvider (then the X buttons are hidden). */
export function useXLogin(): XLogin | null {
  return useContext(XLoginContext);
}
