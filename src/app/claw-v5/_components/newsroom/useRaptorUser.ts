"use client";

import { useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";

export function useRaptorUser() {
  const { authenticated: privyAuthenticated, user: privyUser, ready, login } = usePrivy();
  const { isAuthenticated: phantomAuthenticated, user: phantomUser } = usePhantomConnect();
  const authenticated = privyAuthenticated || phantomAuthenticated;
  const [userId, setUserId] = useState("");

  useEffect(() => {
    const run = async () => {
      if (!ready && !phantomAuthenticated) return;
      if (!authenticated) {
        setUserId("");
        return;
      }
      const authId = privyUser?.id || phantomUser?.id;
      if (!authId) return;
      const email =
        phantomUser?.email ||
        (typeof privyUser?.email === "object" ? privyUser.email?.address : privyUser?.email) ||
        undefined;
      const res = await fetch("/api/user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(privyUser?.id ? { privyId: privyUser.id } : { phantomId: phantomUser!.id }),
          email,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setUserId(data?.user?.id || "");
      }
    };
    void run();
  }, [ready, authenticated, privyUser, phantomUser, phantomAuthenticated]);

  return { authenticated, ready, login, userId };
}
