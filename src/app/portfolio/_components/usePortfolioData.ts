"use client";

import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import type { PortfolioWallet } from "@/lib/contracts/portfolio";

export type PfUser = {
  id: string;
  username: string;
  points: number;
  referralCode?: string | null;
  ethereumWallet?: string | null;
};

/** The signed-in RaptorX user (same lookup the other pages do: POST /api/user). */
export function usePortfolioUser() {
  const { authenticated: privyAuth, ready, user: privyUser } = usePrivy();
  const { isAuthenticated: phantomAuth, user: phantomUser } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;
  const [user, setUser] = useState<PfUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!ready && !phantomAuth) return;
      const authId = privyUser?.id || phantomUser?.id;
      if (!authenticated || !authId) {
        setUser(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        let email: string | undefined;
        if (phantomUser?.email) email = phantomUser.email;
        else if (privyUser) {
          const e = (privyUser as { email?: { address?: string } | string }).email;
          email = (typeof e === "object" && e?.address) || (typeof e === "string" && e) || undefined;
        }
        const res = await fetch("/api/user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(privyUser?.id ? { privyId: privyUser.id } : { phantomId: phantomUser!.id }),
            email,
          }),
        });
        const data = res.ok ? await res.json() : null;
        if (!cancelled) setUser((data?.user as PfUser) ?? null);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [ready, authenticated, privyUser, phantomUser, phantomAuth]);

  return { authenticated, privyAuth, ready: ready || phantomAuth, user, loading };
}

/** Logo of a portfolio wallet: the RaptorX (Privy) wallet wears Base's mark, linked wallets their own. */
const CLIENT_LOGO: Record<string, string> = {
  metamask: "metamask",
  rabby_wallet: "rabby",
  coinbase_wallet: "coinbase",
  coinbase_smart_wallet: "coinbase",
  base_account: "base",
  phantom: "phantom",
  wallet_connect: "walletconnect",
  wallet_connect_v2: "walletconnect",
};
export const walletLogo = (w: Pick<PortfolioWallet, "client"> | null | undefined): string =>
  `/images/brands/${CLIENT_LOGO[w?.client ?? ""] ?? "base"}.webp`;
