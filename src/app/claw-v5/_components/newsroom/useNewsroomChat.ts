"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageData } from "../chat/Message";
import type { PaywallLimitCode } from "@/components/ui/modal/PaywallModal";
import type { PredictionMarketMode } from "../chat/ChatInput";
import { createNdjsonAccumulator } from "@/lib/clawV5/ndjsonStream";

export function useNewsroomChat({
  userId,
  chatId,
  onChatId,
  marketMode,
}: {
  userId: string;
  chatId: string | null;
  onChatId: (id: string) => void;
  marketMode: PredictionMarketMode;
}) {
  const [messages, setMessages] = useState<MessageData[]>([]);
  const [busy, setBusy] = useState(false);
  const [paywall, setPaywall] = useState<PaywallLimitCode | null>(null);
  const createdHere = useRef<string | null>(null);

  useEffect(() => {
    if (!chatId) {
      setMessages([]);
      return;
    }
    // A chat this panel just created already has the question on screen. Reloading it
    // from the server would wipe that question before the first reply lands.
    if (createdHere.current === chatId) {
      createdHere.current = null;
      return;
    }
    let cancelled = false;
    void fetch(`/api/claw-v5/chats/${chatId}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const rows = (data?.chat?.messages ?? []) as { id: string; role: "user" | "assistant"; content: string; createdAt?: string }[];
        setMessages(rows.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  const send = useCallback(
    async (text: string) => {
      if (!userId || !text.trim() || busy) return;
      setBusy(true);
      let id = chatId;
      try {
        if (!id) {
          const created = await fetch("/api/claw-v5/chats", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, title: text.slice(0, 50) || "Newsroom chat" }),
          });
          const data = await created.json();
          id = data?.chat?.id;
          if (!id) throw new Error("Could not start chat");
          createdHere.current = id;
          onChatId(id);
        }
        const tempUser = `temp-user-${Date.now()}`;
        const tempAi = `temp-ai-${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          { id: tempUser, role: "user", content: text, uiKey: tempUser },
          { id: tempAi, role: "assistant", content: "", uiKey: tempAi },
        ]);
        const res = await fetch(`/api/claw-v5/chats/${id}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: text, role: "user", marketMode }),
        });
        if (res.status === 402) {
          const data = await res.json().catch(() => ({}));
          setPaywall(data?.code === "PAID_LIMIT_REACHED" ? "PAID_LIMIT_REACHED" : "FREE_LIMIT_REACHED");
          setMessages((prev) => prev.filter((m) => m.id !== tempUser && m.id !== tempAi));
          return;
        }
        if (!res.ok || !res.body) throw new Error("Claw did not answer");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let assistant = "";
        const acc = createNdjsonAccumulator((obj) => {
          if (obj.type === "chunk" && typeof obj.content === "string") assistant += obj.content;
          if (obj.type === "reportDelta" && typeof obj.content === "string") assistant += obj.content;
          if (obj.type === "aiMessage" && obj.data && typeof obj.data === "object") {
            const msg = obj.data as { id?: string; content?: string };
            if (msg.content) assistant = msg.content;
            if (msg.id) {
              setMessages((prev) =>
                prev.map((m) => (m.uiKey === tempAi ? { ...m, id: msg.id!, content: assistant } : m)),
              );
              return;
            }
          }
          setMessages((prev) => prev.map((m) => (m.uiKey === tempAi ? { ...m, content: assistant } : m)));
        });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc.push(decoder.decode(value, { stream: true }));
        }
        acc.flush();
      } catch (error) {
        console.error(error);
      } finally {
        setBusy(false);
      }
    },
    [busy, chatId, marketMode, onChatId, userId],
  );

  return { busy, messages, send, paywall, clearPaywall: () => setPaywall(null), reset: () => setMessages([]) };
}
