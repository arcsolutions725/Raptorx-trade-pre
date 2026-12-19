"use client";

/**
 * Floating "Ask Claw" button and its pop-up chat (design: js/universal.js `.claw-fab` + css/app.css
 * `.cf-*`). The button opens a small Claw panel on the same page: "Try asking" suggestions, then the
 * conversation, answered by the real Claw backend (the same chat + streaming API as Claw AI 5.0).
 * The panel's open button (top right) and "Continue in Claw" under an answer open this conversation
 * on the Claw page. Tablet and desktop only; pages hide it while their Rex Pilot sidebar is open.
 */

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import { TokenLogo } from "@/app/claw-v5/_components/chat/TokenLogo";
import remarkGfm from "remark-gfm";
import { ArrowRight, ArrowUpRight, X } from "lucide-react";
import { usePrivy } from "@privy-io/react-auth";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { createNdjsonAccumulator } from "@/lib/clawV5/ndjsonStream";
import { markClawV5ScrollToInput } from "@/lib/clawV5/scrollIntent";
import "@/styles/pages/ask-claw.css";

export type AskClawContext = "screener" | "predictions" | "exchange" | "default";

/** Subtitle and "Try asking" prompts per page (design/js/universal.js ctx). */
const CONTEXTS: Record<AskClawContext, { sub: string; ask: string[] }> = {
  screener: {
    sub: "Ask about tokens and markets",
    ask: [
      "Which tokens are pumping on Base right now?",
      "Summarize the top Golden Reports this week",
      "What are Polymarket and Kalshi odds for the Fed decision?",
    ],
  },
  predictions: {
    sub: "Ask about prediction markets",
    ask: [
      "What are the hottest markets today?",
      "Best arbitrage between Kalshi and Polymarket?",
      "Who is favored to win the 2027 NFL Championship?",
    ],
  },
  exchange: {
    sub: "Ask before you swap",
    ask: [
      "Is now a good time to swap ETH into VVV?",
      "Which Base token has the most liquidity?",
      "What fees will I pay on this swap?",
    ],
  },
  default: {
    sub: "Ask about tokens and markets",
    ask: [
      "Which tokens are pumping on Base right now?",
      "Summarize the top Golden Reports this week",
      "What are Polymarket and Kalshi odds for the Fed decision?",
    ],
  },
};

/** Shown while Claw works, until the backend sends its own status (design: rotating words). */
const THINK_STEPS = ["Understanding your question…", "Scanning markets…", "Reading the order books…", "Writing the answer…"];

type Turn = {
  id: number;
  question: string;
  /** raw answer markdown as streamed / saved */
  answer: string;
  status: "waiting" | "streaming" | "done" | "error";
  /** backend status label ("Searching markets…") while waiting */
  label?: string;
  error?: string;
};

/** Cards and charts (```topmarkets``` etc.) and the Sources list only render on the Claw page. */
function answerForPanel(md: string): { text: string; hasCards: boolean } {
  let hasCards = false;
  let text = md.replace(/```(?:rexmarkets|topmarkets|cryptotech)\b[\s\S]*?(?:```|$)/gi, () => {
    hasCards = true;
    return "";
  });
  const src = Array.from(text.matchAll(/(^|\n)\s*(#{1,6}\s*)?Sources\s*:?\s*(?=\n)/gi));
  if (src.length) text = text.slice(0, src[src.length - 1].index ?? text.length);
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), hasCards };
}

function ClawMark({ size, pulse = false }: { size: number; pulse?: boolean }) {
  return (
    <span className={pulse ? "cf-mark cf-mark--pulse" : "cf-mark"} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="claw-ico claw-logo" src="/images/claw-logo-96.webp" width={size} height={size} alt="" />
    </span>
  );
}

export function AskClawFab({ context = "default" }: { context?: AskClawContext }) {
  const ctx = CONTEXTS[context];
  const panelId = useId();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const busy = turns.some((t) => t.status === "waiting" || t.status === "streaming");

  const btnRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const userIdRef = useRef<string | null>(null);
  const turnSeq = useRef(0);

  const { authenticated: privyAuth, user: privyUser } = usePrivy();
  const { isAuthenticated: phantomAuth, user: phantomUser } = usePhantomConnect();
  const authenticated = privyAuth || phantomAuth;

  useEffect(() => {
    if (authenticated) setNeedLogin(false);
    else userIdRef.current = null;
  }, [authenticated]);

  // A running answer is not cancelled when the panel unmounts (e.g. "Open full chat" mid-answer):
  // the server finishes it and saves it to the chat, so it is there on the Claw page.

  const show = useCallback((on: boolean) => {
    setOpen(on);
    if (on) window.setTimeout(() => inputRef.current?.focus(), 160);
    else btnRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") show(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, show]);

  // keep the newest message in view while it streams (unless the reader scrolled up)
  const stickRef = useRef(true);
  useEffect(() => {
    const el = bodyRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [turns, needLogin]);

  // rotating "thinking" words until the backend sends a status
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const t = window.setInterval(() => setStep((k) => Math.min(k + 1, THINK_STEPS.length - 1)), 900);
    return () => window.clearInterval(t);
  }, [busy]);

  /** The RaptorX user id (POST /api/user, same lookup as the Claw page). */
  const resolveUserId = useCallback(async (): Promise<string | null> => {
    if (userIdRef.current) return userIdRef.current;
    const authId = privyUser?.id || phantomUser?.id;
    if (!authId) return null;
    let email: string | undefined;
    if (phantomUser?.email) email = phantomUser.email;
    else if (privyUser) {
      const e = (privyUser as { email?: { address?: string } | string }).email;
      email = (typeof e === "object" && e?.address) || (typeof e === "string" && e) || undefined;
    }
    const res = await fetch("/api/user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(privyUser?.id ? { privyId: privyUser.id } : { phantomId: phantomUser!.id }), email }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    userIdRef.current = (data?.user?.id as string | undefined) ?? null;
    return userIdRef.current;
  }, [privyUser, phantomUser]);

  const patchTurn = (id: number, patch: Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const ask = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q || busy) return;
      if (!authenticated) {
        setNeedLogin(true);
        setInput(q); // kept, so it can be sent after logging in
        return;
      }
      setInput("");
      if (inputRef.current) inputRef.current.style.height = "";
      stickRef.current = true;
      const id = ++turnSeq.current;
      const history = turns
        .filter((t) => t.status === "done" && t.answer.trim())
        .flatMap((t) => [
          { role: "user" as const, content: t.question },
          { role: "assistant" as const, content: t.answer },
        ]);
      setTurns((prev) => [...prev, { id, question: q, answer: "", status: "waiting" }]);

      try {
        const userId = await resolveUserId();
        if (!userId) throw new Error("Couldn't find your account. Try logging in again.");
        let cid = chatId;
        if (!cid) {
          const r = await fetch("/api/claw-v5/chats", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, title: q.substring(0, 50) || "New Chat" }),
          });
          if (!r.ok) throw new Error("Claw couldn't start a chat. Try again.");
          cid = ((await r.json())?.chat?.id as string | undefined) ?? null;
          if (!cid) throw new Error("Claw couldn't start a chat. Try again.");
          setChatId(cid);
        }

        const res = await fetch(`/api/claw-v5/chats/${cid}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: q, role: "user", history, marketMode: "Markets" }),
        });
        if (!res.ok || !res.body) throw new Error("Claw couldn't answer that. Try again.");

        let report = "";
        let chunks = "";
        let final: string | null = null;
        // the accumulator swallows throws from this callback, so errors are recorded and checked after
        let streamError: string | null = null;
        const ndjson = createNdjsonAccumulator((o) => {
          if (o.type === "status" && typeof o.label === "string") {
            patchTurn(id, { label: o.label });
          } else if (o.type === "reportDelta") {
            report += String(o.text ?? "");
            patchTurn(id, { answer: report + chunks, status: "streaming" });
          } else if (o.type === "chunk") {
            chunks += String(o.content ?? "");
            patchTurn(id, { answer: report + chunks, status: "streaming" });
          } else if (o.type === "aiMessage") {
            final = String((o.data as { content?: string } | undefined)?.content ?? "");
          } else if (o.type === "error") {
            streamError = String(o.error || "Claw couldn't answer that. Try again.");
          }
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          ndjson.push(decoder.decode(value, { stream: true }));
        }
        ndjson.flush();
        const answer = final ?? report + chunks;
        if (streamError && !answer.trim()) throw new Error(streamError);
        patchTurn(id, { answer, status: "done", label: undefined });
      } catch (e) {
        patchTurn(id, {
          status: "error",
          error: e instanceof Error && e.message ? e.message : "Claw couldn't answer that. Try again.",
        });
      }
    },
    [authenticated, busy, chatId, resolveUserId, turns],
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(input);
  };

  const fullChatHref = chatId ? `/claw-v5/${chatId}` : "/claw-v5";
  const onOpenFull = () => {
    if (!chatId) markClawV5ScrollToInput();
  };

  return (
    <>
      <section
        className="rx-cf"
        id={panelId}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        hidden={!open}
      >
        <header className="cf-head">
          <ClawMark size={20} />
          <div className="cf-title">
            <b id={titleId}>Claw AI 5.0</b>
            <span>{ctx.sub}</span>
          </div>
          <Link
            className="rx-icon-btn cf-ctl"
            href={fullChatHref}
            onClick={onOpenFull}
            aria-label="Open the full Claw chat"
            title="Open full chat"
          >
            <ArrowUpRight className="size-[13px]" strokeWidth={2.4} aria-hidden="true" />
          </Link>
          <button
            className="rx-icon-btn cf-ctl"
            type="button"
            aria-label="Close Claw"
            title="Close"
            onClick={() => show(false)}
          >
            <X className="size-[13px]" strokeWidth={2.4} aria-hidden="true" />
          </button>
        </header>

        <div
          className="cf-body"
          ref={bodyRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {turns.length === 0 && !needLogin ? (
            <div className="cf-intro">
              <span className="rx-eyebrow">Try asking</span>
              {ctx.ask.map((a) => (
                <button key={a} className="cf-chip" type="button" onClick={() => void ask(a)}>
                  {a}
                  <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : null}

          {/* Like the design, the panel shows the latest question and answer; earlier ones stay in the
              same chat (sent as history), so "Continue in Claw" opens the whole conversation. */}
          {turns.slice(-1).map((t) => {
            const { text, hasCards } = answerForPanel(t.answer);
            return (
              <div key={t.id} className="cf-turn">
                <div className="cf-user">{t.question}</div>
                <div className="cf-claw" aria-live="polite">
                  <ClawMark size={16} pulse={t.status === "waiting" || t.status === "streaming"} />
                  {t.status === "error" ? (
                    <div className="cf-answer">
                      <p className="cf-err">{t.error}</p>
                      <Link className="rx-btn rx-btn--secondary rx-btn--s" href={fullChatHref} onClick={onOpenFull}>
                        Open Claw
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  ) : !text ? (
                    t.status === "done" ? (
                      <div className="cf-answer">
                        <p>
                          Your answer is ready. Open it in Claw to see the full breakdown with markets, odds and
                          sources.
                        </p>
                        <Link className="rx-btn rx-btn--secondary rx-btn--s" href={fullChatHref}>
                          Continue in Claw
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </Link>
                      </div>
                    ) : (
                      <div className="cf-think">
                        <span className="cf-shine">{t.label || THINK_STEPS[step]}</span>
                        <span className="cf-dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      </div>
                    )
                  ) : (
                    <div className="cf-answer">
                      <div className="cf-md">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => (
                              <a href={href} target="_blank" rel="noopener noreferrer">
                                {children}
                              </a>
                            ),
                            img: ({ src, alt, title }) =>
                              alt === "logo" ? (
                                <TokenLogo src={typeof src === "string" ? src : undefined} symbol={title || ""} />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={typeof src === "string" ? src : undefined} alt={alt || ""} loading="lazy" style={{ maxWidth: "100%", borderRadius: 10 }} />
                              ),
                          }}
                        >
                          {text}
                        </ReactMarkdown>
                      </div>
                      {t.status === "done" ? (
                        <>
                          {hasCards ? (
                            <p className="cf-small">Market cards and charts for this answer are in the full chat.</p>
                          ) : null}
                          <Link className="rx-btn rx-btn--secondary rx-btn--s" href={fullChatHref}>
                            Continue in Claw
                            <ArrowRight className="size-3" aria-hidden="true" />
                          </Link>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {needLogin ? (
            <div className="cf-claw">
              <ClawMark size={16} />
              <div className="cf-answer">
                <p>Log in to ask Claw. Your question stays in the box below.</p>
                <button
                  className="rx-btn rx-btn--primary rx-btn--s"
                  type="button"
                  onClick={() => requestShellAction("account")}
                >
                  Log in
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <form className="cf-compose" onSubmit={onSubmit}>
          <label htmlFor={`${panelId}-input`} className="sr-only">
            Message Claw
          </label>
          <textarea
            id={`${panelId}-input`}
            ref={inputRef}
            rows={1}
            value={input}
            placeholder="Ask Claw anything…"
            onChange={(e) => {
              setInput(e.target.value);
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            className="rx-btn rx-btn--claw rx-btn--s"
            type="submit"
            aria-label="Send to Claw"
            disabled={busy || !input.trim()}
          >
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </form>
      </section>

      <button
        ref={btnRef}
        type="button"
        onClick={() => show(!open)}
        className={open ? "rx-ask-claw is-open" : "rx-ask-claw"}
        aria-expanded={open}
        aria-controls={panelId}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/claw-logo-96.webp" alt="" width={24} height={24} className="claw-ico" />
        Ask Claw
        <span className="rx-ask-claw__ring" aria-hidden="true" />
      </button>
    </>
  );
}
