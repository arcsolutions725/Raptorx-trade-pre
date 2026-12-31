"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { QuickBuy } from "@/components/trading/QuickBuy";
import { PaywallModal } from "@/components/ui/modal/PaywallModal";
import { showErrorNotification, showSuccessNotification } from "@/components/ui/notification";
import { hrefForExchange, hrefForStack, STACK_STUDIO_HREF } from "@/lib/appRoutes";
import { consumeClawV5Prefill } from "@/lib/clawV5/scrollIntent";
import { NEWS_TOPICS, type NewsMarket, type NewsStory, type NewsroomFeed, type NewsToken } from "@/lib/newsroom/types";
import { uniqueStackItems } from "@/lib/stacks/items";
import type { StackRecord } from "@/lib/stacks/server";
import { NavIcon } from "./NavIcons";
import ChatInput, { type PredictionMarketMode } from "../chat/ChatInput";
import Message from "../chat/Message";
import { useNewsroomChat } from "./useNewsroomChat";
import { useRaptorUser } from "./useRaptorUser";
import { StackGraph } from "./StackGraph";
import { STACK_THEME_TOKENS } from "@/lib/stacks/theme";

type View = "news" | "stacks" | "graph" | "following" | "mine";

function rel(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

function topicLabel(cat: string) {
  return NEWS_TOPICS.find(([id]) => id === cat)?.[1] ?? cat;
}

function storyPrompt(s: NewsStory, full: boolean) {
  const market = s.m
    ? `Linked market: ${s.m.question} (${s.m.yesCents}¢ Yes on ${venueName(s.m.provider)}, ${s.m.volume}, ends ${s.m.ends}).`
    : "No linked prediction market.";
  const tokens = s.crypto
    .map((t) => `${t.symbol}${t.priceUsd != null ? ` $${t.priceUsd}` : ""}${t.changePct != null ? ` ${t.changePct > 0 ? "+" : ""}${t.changePct.toFixed(2)}%` : ""}`)
    .join(", ");
  const brief = s.r.map((line) => plainNewsText(line)).filter(Boolean).join(" ");
  return `${full ? "Full report" : "What does this mean for my trades?"}: ${s.h}. ${plainNewsText(s.s)} ${market}${tokens ? ` Live tokens: ${tokens}.` : ""}${brief ? ` Brief: ${brief}` : ""}`;
}

function plainNewsText(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function venueName(provider: NewsMarket["provider"]) {
  if (provider === "limitless") return "Limitless";
  if (provider === "myriad") return "Myriad";
  if (provider === "predictfun") return "Predict Fun";
  if (provider === "kalshi") return "Kalshi";
  return "Polymarket";
}

function kfmt(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K`;
  return String(n);
}

function pctLbl(n: number | null) {
  if (n == null || !Number.isFinite(n)) return "";
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function tokenLogo(symbol: string) {
  const s = symbol.toLowerCase();
  if (s === "eth") return "/images/tokens/eth.webp";
  if (s === "usdc") return "/images/tokens/usdc.webp";
  if (s === "aero" || s === "degen") return `/landing/tokens/${s}.webp`;
  return null;
}

function Spark({ seed, up }: { seed: number; up: boolean }) {
  let v = 20;
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) {
    v += Math.sin(i * 1.7 + seed) * 2.4 + (up ? 0.45 : -0.45);
    pts.push(`${i * 4},${32 - Math.max(2, Math.min(30, v))}`);
  }
  return (
    <svg className="nr-spark" viewBox="0 0 92 32" aria-hidden="true">
      <polyline points={pts.join(" ")} fill="none" stroke={up ? "var(--rx-up)" : "var(--rx-down)"} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

const AMT_PRESETS = [10, 25, 100];

function amtLbl(v: number) {
  return `$${v % 1 ? v.toFixed(2) : v.toLocaleString("en-US")}`;
}

function AmtSeg({ amt, onAmt }: { amt: number; onAmt: (v: number) => void }) {
  const custom = !AMT_PRESETS.includes(amt);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (!editing) return;
    done.current = false;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const v = Math.round(parseFloat(draft) * 100) / 100;
    if (save && v >= 1 && v <= 10000) {
      onAmt(v);
      showSuccessNotification(`1-click amount set to ${amtLbl(v)}`);
    } else if (save && draft.trim()) {
      showErrorNotification("Enter an amount from $1 to $10,000");
    }
    setEditing(false);
  };

  return (
    <div className="nr-amt" role="group" aria-label="1-click amount">
      <span>1-click</span>
      {AMT_PRESETS.map((v) => (
        <button
          key={v}
          type="button"
          className={v === amt && !editing ? "is-on" : ""}
          aria-pressed={v === amt && !editing}
          onClick={() => {
            done.current = true;
            setEditing(false);
            onAmt(v);
          }}
        >
          ${v}
        </button>
      ))}
      {editing ? (
        <label className="nr-amt__in">
          <span aria-hidden="true">$</span>
          <input
            ref={inputRef}
            type="number"
            inputMode="decimal"
            min={1}
            max={10000}
            step="any"
            placeholder="Amount"
            aria-label="Custom 1-click amount in dollars"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                finish(true);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                finish(false);
              }
            }}
            onBlur={() => finish(true)}
          />
        </label>
      ) : (
        <button
          type="button"
          className={`nr-amt__c${custom ? " is-on" : ""}`}
          aria-pressed={custom}
          aria-label={custom ? `Custom amount ${amtLbl(amt)}, change it` : "Type a custom amount"}
          onClick={() => {
            setDraft(custom ? String(amt) : "");
            setEditing(true);
          }}
        >
          {custom ? amtLbl(amt) : "Custom"}
        </button>
      )}
    </div>
  );
}

export default function NewsroomApp() {
  const router = useRouter();
  const params = useSearchParams();
  const view = ((params.get("view") as View) || "news") as View;
  const topic = params.get("topic") || "all";
  const { authenticated, login, userId } = useRaptorUser();
  const [feed, setFeed] = useState<NewsroomFeed | null>(null);
  const [stacks, setStacks] = useState<StackRecord[]>([]);
  const [mine, setMine] = useState<{
    stacks: StackRecord[];
    rewards: { earned: number; available: number; thisMonth: number; forks: number; followers: number };
  } | null>(null);
  const [following, setFollowing] = useState<{ stacks: StackRecord[]; sources: string[] }>({ stacks: [], sources: [] });
  const [chats, setChats] = useState<{ id: string; title: string }[]>([]);
  const [sort, setSort] = useState("top");
  const [paused, setPaused] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatWide, setChatWide] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatAbout, setChatAbout] = useState("Ask about today's news");
  const [prefill, setPrefill] = useState("");
  const [marketMode, setMarketMode] = useState<PredictionMarketMode>("Markets");
  const [loginNeed, setLoginNeed] = useState<string | null>(null);
  const [story, setStory] = useState<NewsStory | null>(null);
  const [tokenBuy, setTokenBuy] = useState<NewsToken | null>(null);
  const [addStory, setAddStory] = useState<NewsStory | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);
  const [railHidden, setRailHidden] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const [amt, setAmtState] = useState(25);
  const setAmt = (v: number) => {
    setAmtState(v);
    try {
      localStorage.setItem("rx-1click-amt", String(v));
    } catch {
      /* no storage */
    }
  };
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const [followTab, setFollowTab] = useState<"all" | "src" | "stack">("all");
  const [srcPop, setSrcPop] = useState<string | null>(null);
  const [mktPop, setMktPop] = useState<NewsMarket | null>(null);
  const [tokPop, setTokPop] = useState<NewsToken | null>(null);
  const chat = useNewsroomChat({ userId, chatId, onChatId: setChatId, marketMode });

  const go = (next: View, extra?: Record<string, string>) => {
    const sp = new URLSearchParams();
    if (next !== "news") sp.set("view", next);
    if (extra) Object.entries(extra).forEach(([k, v]) => sp.set(k, v));
    const q = sp.toString();
    try {
      sessionStorage.setItem("rx-last-view", next === "news" ? (extra?.topic ? `news/${extra.topic}` : "news") : next);
    } catch {
      /* no storage */
    }
    router.push(q ? `/claw-v5?${q}` : "/claw-v5");
  };

  useEffect(() => {
    const q = consumeClawV5Prefill();
    if (q) setPrefill(q);
  }, []);

  useEffect(() => {
    try {
      const v = Number(localStorage.getItem("rx-1click-amt"));
      if (v >= 1 && v <= 10000) setAmtState(v);
    } catch {
      /* no storage */
    }
  }, []);

  useEffect(() => {
    void fetch("/api/newsroom")
      .then((r) => r.json())
      .then((d) => setFeed(d?.stories ? d : { stories: [], topics: [], pulse: [], movers: [] }))
      .catch(() => setFeed({ stories: [], topics: [], pulse: [], movers: [] }));
  }, []);

  useEffect(() => {
    void fetch(`/api/stacks?sort=${sort}${userId ? `&userId=${userId}` : ""}`)
      .then((r) => r.json())
      .then((d) => setStacks(d.stacks || []))
      .catch(() => setStacks([]));
  }, [sort, userId]);

  useEffect(() => {
    if (!userId) {
      setMine(null);
      setFollowing({ stacks: [], sources: [] });
      setChats([]);
      return;
    }
    void fetch(`/api/stacks/mine?userId=${userId}`)
      .then((r) => r.json())
      .then((d) => (d?.stacks ? setMine(d) : setMine({ stacks: [], rewards: { earned: 0, available: 0, thisMonth: 0, forks: 0, followers: 0 } })))
      .catch(() => setMine({ stacks: [], rewards: { earned: 0, available: 0, thisMonth: 0, forks: 0, followers: 0 } }));
    void fetch(`/api/stacks/following?userId=${userId}`)
      .then((r) => r.json())
      .then((d) => setFollowing({ stacks: d.stacks || [], sources: d.sources || [] }))
      .catch(() => undefined);
    void fetch(`/api/newsroom/follow?userId=${userId}`)
      .then((r) => r.json())
      .then((d) => setFollowing((prev) => ({ ...prev, sources: d.sources || prev.sources })))
      .catch(() => undefined);
    void fetch(`/api/claw-v5/chats?userId=${userId}`)
      .then((r) => r.json())
      .then((d) => setChats((d.chats || []).map((c: { id: string; title: string }) => ({ id: c.id, title: c.title }))))
      .catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    if (view !== "news" || paused || chatOpen) return;
    const el = document.getElementById("nrScroll");
    if (!el) return;
    const t = window.setInterval(() => {
      el.scrollTop += 1;
    }, 40);
    return () => window.clearInterval(t);
  }, [view, paused, chatOpen]);

  useEffect(() => {
    const el = document.getElementById("nrScroll");
    if (!el) return;
    const onScroll = () => setStuck(el.scrollTop > 24);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [view]);

  const jumpStory = (id: string) => {
    if (view !== "news" || topic !== "all") go("news");
    window.setTimeout(() => {
      document.getElementById(`n-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
  };

  const stories = useMemo(() => {
    const list = feed?.stories ?? [];
    const filtered = topic === "all" ? list : list.filter((s) => s.cat === topic);
    if (!following.sources.length) return filtered;
    return [...filtered].sort((a, b) => Number(following.sources.includes(b.src)) - Number(following.sources.includes(a.src)));
  }, [feed, topic, following.sources]);

  const needLogin = (reason: string, then?: () => void) => {
    if (authenticated && userId) {
      then?.();
      return;
    }
    if (authenticated && !userId) return;
    setLoginNeed(reason);
  };

  const pendingAsk = useRef<{ text: string; about: string } | null>(null);

  const ask = useCallback(
    (text: string, about?: string) => {
      const title = about || "Ask about today's news";
      if (authenticated && !userId) {
        pendingAsk.current = { text, about: title };
        setChatAbout(title);
        setChatOpen(true);
        return;
      }
      needLogin("Log in to ask Claw", () => {
        setChatAbout(title);
        setChatOpen(true);
        void chat.send(text);
      });
    },
    [authenticated, chat, userId],
  );

  useEffect(() => {
    if (!userId || !pendingAsk.current) return;
    const next = pendingAsk.current;
    pendingAsk.current = null;
    setChatAbout(next.about);
    setChatOpen(true);
    void chat.send(next.text);
  }, [userId, chat]);

  const followSource = async (source: string, on: boolean) => {
    needLogin("Log in to follow this source", async () => {
      const res = await fetch("/api/newsroom/follow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, source, follow: on }),
      });
      const data = await res.json();
      setFollowing((prev) => ({ ...prev, sources: data.sources || [] }));
    });
  };

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <RexHeader onHistoryClick={() => router.push("/claw-v5/library")} showExchangeButton={false} />
      <div className="nr-shell">
        <div className={`nr${chatOpen ? " is-chat" : ""}${chatWide ? " is-wide" : ""}${railHidden ? " is-norail" : ""}`} data-view={view}>
          <aside className="nr-rail" aria-label="Claw AI 5.0">
            <div className="nr-rail__brand">
              <span className="claw-mark">
                <img className="claw-ico" src="/images/claw-logo-96.webp" width={20} height={20} alt="" />
              </span>
              <span>
                Claw AI <b>5.0</b>
              </span>
              <button className="rx-icon-btn rx-icon-btn--s nr-rail__hide" type="button" aria-label="Hide panel" title="Hide panel" onClick={() => setRailHidden(true)}>
                <NavIcon name="panel" size={15} />
              </button>
            </div>
            <nav className="nr-nav" aria-label="Newsroom">
              <a href="/claw-v5" aria-current={view === "news" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("news"); }}>
                <NavIcon name="globe" />
                World Pulse
              </a>
              <a href="/claw-v5?view=stacks" aria-current={view === "stacks" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("stacks"); }}>
                <NavIcon name="stack" />
                Discover Stacks
              </a>
              <a href="/claw-v5?view=graph" aria-current={view === "graph" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("graph"); }}>
                <NavIcon name="fork" />
                Stack Graph
              </a>
              <a href="/claw-v5?view=following" aria-current={view === "following" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("following"); }}>
                <NavIcon name="eye" />
                Following
                {following.stacks.filter((s) => s.hasNew).length ? <span className="nr-nav__n nr-nav__n--fol rx-num">{following.stacks.filter((s) => s.hasNew).length}</span> : null}
              </a>
              <a href="/claw-v5?view=mine" aria-current={view === "mine" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("mine"); }}>
                <NavIcon name="wallet" />
                My Stacks
                {mine?.rewards.available ? <span className="nr-nav__n rx-num">${mine.rewards.available.toFixed(0)}</span> : null}
              </a>
            </nav>
            <Link className="rx-btn rx-btn--secondary nr-create" href={STACK_STUDIO_HREF}>
              <NavIcon name="plus" size={15} />
              Create a Stack
            </Link>
            {view === "news" ? (
              <>
                <span className="rx-eyebrow nr-rail__label">Topics</span>
                <ul className="nr-topics">
                  {(feed?.topics ?? []).map((t) => (
                    <li key={t.id}>
                      <a
                        href={t.id === "all" ? "/claw-v5" : `/claw-v5?topic=${t.id}`}
                        aria-current={topic === t.id ? "page" : undefined}
                        onClick={(e) => {
                          e.preventDefault();
                          go("news", t.id === "all" ? undefined : { topic: t.id });
                        }}
                      >
                        {t.label}
                        <span>{t.count}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <div className="nr-chats">
              <div className="nr-chats__head">
                <span className="rx-eyebrow">Recent chats</span>
                <Link href="/claw-v5/library" className="rx-icon-btn rx-icon-btn--s" aria-label="Chat history">
                  ⌕
                </Link>
              </div>
              <label className="rx-input nr-chats__search">
                <span className="sr-only">Search chats</span>
                <input type="search" value={chatSearch} onChange={(e) => setChatSearch(e.target.value)} placeholder="Search chats" autoComplete="off" />
              </label>
              <ul className="claw-hist">
                {chats
                  .filter((c) => !chatSearch.trim() || c.title.toLowerCase().includes(chatSearch.trim().toLowerCase()))
                  .slice(0, 6)
                  .map((c) => (
                    <li key={c.id}>
                      <Link href={`/claw-v5/${c.id}`}>{c.title}</Link>
                    </li>
                  ))}
              </ul>
            </div>
          </aside>

          {railHidden ? (
            <button type="button" className="rx-icon-btn nr-railshow" aria-label="Show panel" onClick={() => setRailHidden(false)}>
              ▤
            </button>
          ) : null}
          <main className="nr-main" aria-label="Global Newsroom">
            <div className="nr-scroll" id="nrScroll">
              <div className="nr-view" id="view">
                <nav className="nr-mnav" aria-label="Newsroom">
                  {(
                    [
                      ["news", "Pulse", "globe"],
                      ["stacks", "Stacks", "stack"],
                      ["graph", "Graph", "fork"],
                      ["following", "Following", "eye"],
                      ["mine", "Mine", "wallet"],
                    ] as const
                  ).map(([id, label, icon]) => (
                    <button
                      key={id}
                      type="button"
                      className={view === id ? "is-on" : undefined}
                      aria-current={view === id ? "page" : undefined}
                      onClick={() => go(id)}
                    >
                      <NavIcon name={icon} size={14} />
                      {label}
                      {id === "following" && following.sources.length + following.stacks.length ? (
                        <span className="nr-mnav__n rx-num">{following.sources.length + following.stacks.length}</span>
                      ) : null}
                    </button>
                  ))}
                  <Link href={STACK_STUDIO_HREF}>
                    <NavIcon name="plus" size={14} />
                    Create
                  </Link>
                </nav>
                {view === "news" ? (
                  <>
                    <div className={`nr-sticky${stuck ? " is-stuck is-scrolled" : ""}`} id="nrSticky">
                      <div className="nr-head">
                        <div>
                          <span className="rx-eyebrow">
                            {new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })} · Global Newsroom
                          </span>
                          <h1>World Pulse</h1>
                          <p>Today&apos;s headlines, the markets they move, and 1-click trades. Ask Claw beside the news.</p>
                        </div>
                        <div className="nr-head__tools">
                          <button type="button" className={`nr-play${paused ? "" : " is-on"}`} aria-pressed={!paused} onClick={() => setPaused((v) => !v)}>
                            <span>{paused ? "Play" : "Pause"}</span>
                          </button>
                          <AmtSeg amt={amt} onAmt={setAmt} />
                        </div>
                      </div>
                      <div className="nr-cats">
                        {(feed?.topics ?? []).map((t) => (
                          <button key={t.id} type="button" className={`rx-chip${topic === t.id ? " is-active" : ""}`} aria-pressed={topic === t.id} onClick={() => go("news", t.id === "all" ? undefined : { topic: t.id })}>
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="nr-feed">
                      {stories.map((s, i) => (
                        <article key={s.id} className={`nc${i === 0 ? " nc--lead" : ""}`} id={`n-${s.id}`}>
                          <div className="nc__meta">
                            <button type="button" className="nc__src" onClick={() => setSrcPop(s.src)}>
                              {s.src}
                            </button>
                            <button type="button" className={`nc__fol${following.sources.includes(s.src) ? " is-on" : ""}`} onClick={() => followSource(s.src, !following.sources.includes(s.src))}>
                              {following.sources.includes(s.src) ? "Following" : "Follow"}
                            </button>
                            <span>{s.time}</span>
                            {s.hot ? <span className="nc__hot">Breaking</span> : null}
                          </div>
                          {s.img ? <img src={s.img} alt="" className="nc__img" /> : null}
                          <h3 className="nc__h">
                            <button type="button" onClick={() => setStory(s)}>
                              {s.h}
                            </button>
                          </h3>
                          <p className="nc__s">{plainNewsText(s.s)}</p>
                          {s.m ? (
                            <div className="nc__mk">
                              <button type="button" className="nc__mq" onClick={() => setMktPop(s.m)}>
                                <span className="nr-mk-ico">⏱</span>
                                <span>
                                  <b>{s.m.question}</b>
                                  <span className="rx-small">
                                    {venueName(s.m.provider)} · {s.m.volume} · {s.m.ends}
                                  </span>
                                </span>
                              </button>
                              <div className="nc__prob">
                                <i style={{ width: `${s.m.yesCents}%` }} />
                              </div>
                              <div className="nr-yn">
                                <button type="button" className="rx-yes" onClick={() => needLogin("Log in to place this trade", () => router.push(s.m!.href))}>
                                  Yes <span className="rx-num">{s.m.yesCents}¢</span>
                                </button>
                                <button type="button" className="rx-no" onClick={() => needLogin("Log in to place this trade", () => router.push(s.m!.href))}>
                                  No <span className="rx-num">{100 - s.m.yesCents}¢</span>
                                </button>
                              </div>
                            </div>
                          ) : null}
                          {s.p.length ? (
                            <div className="nc__more">
                              {s.p.map((m) => (
                                <div key={m.id} className="nc__mx">
                                  <Link href={m.href} className="nc__mxq">
                                    <b>{m.question}</b>
                                    <span className="rx-small">{venueName(m.provider)}</span>
                                  </Link>
                                  <span className="rx-num nc__mxy">{m.yesCents}%</span>
                                  <div className="nr-yn">
                                    <button type="button" className="rx-yes" onClick={() => needLogin("Log in to place this trade", () => router.push(m.href))}>
                                      Yes
                                    </button>
                                    <button type="button" className="rx-no" onClick={() => needLogin("Log in to place this trade", () => router.push(m.href))}>
                                      No
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : null}
                          {s.crypto.length || s.stocks.length ? (
                            <div className="nr-toks nr-toks--g">
                              {s.crypto.length ? (
                                <div className="nr-tgrp">
                                  <span className="nr-tg">Crypto</span>
                                  <div className="nr-tgrp__l">
                                    {s.crypto.map((t) => (
                                      <span key={t.symbol} className="nr-tok">
                                        <button type="button" className="nr-tok__n" onClick={() => setTokPop(t)}>
                                          <b>{t.symbol}</b>
                                        </button>
                                        <span className="rx-num">{t.priceUsd != null ? `$${t.priceUsd.toFixed(2)}` : "—"}</span>
                                        {t.changePct != null ? <span className={`rx-num ${t.changePct >= 0 ? "is-up" : "is-down"}`}>{t.changePct.toFixed(1)}%</span> : null}
                                        <button type="button" className="nr-tok__b" onClick={() => needLogin("Log in to place this trade", () => setTokenBuy(t))}>
                                          Buy
                                        </button>
                                        <button type="button" className="nr-tok__s" onClick={() => needLogin("Log in to place this trade", () => router.push(t.address ? hrefForExchange({ to: t.address }) : "/exchange"))}>
                                          Sell
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {s.stocks.length ? (
                                <div className="nr-tgrp">
                                  <span className="nr-tg">Stocks</span>
                                  <div className="nr-tgrp__l">
                                    {s.stocks.map((t) => (
                                      <span key={t.symbol} className="nr-tok">
                                        <b>{t.symbol}</b>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                          <div className="nc__acts">
                            <button type="button" className="nc__act nc__act--rep" onClick={() => setPreviewId((id) => (id === s.id ? null : s.id))}>
                              Preview report
                            </button>
                            <button type="button" className="nc__act nc__act--claw" onClick={() => ask(storyPrompt(s, false), s.h)}>
                              Ask Claw
                            </button>
                            <button type="button" className="nc__act" onClick={() => needLogin("Log in to add these markets to a Stack", () => setAddStory(s))}>
                              Add markets to a Stack
                            </button>
                          </div>
                          {previewId === s.id ? (
                            <div className="nc__rep" id={`r-${s.id}`}>
                              <div className="nc__rep-h">
                                <b>Claw preview</b>
                                <span className="rx-small">from the headline, the market and its order book</span>
                              </div>
                              {s.r[0] ? <p>{plainNewsText(s.r[0])}</p> : null}
                              <ul>
                                {s.r.slice(1).map((line) => (
                                  <li key={line}>{plainNewsText(line)}</li>
                                ))}
                              </ul>
                              <div className="nc__rep-acts">
                                <button
                                  type="button"
                                  className="rx-btn rx-btn--claw rx-btn--s"
                                  onClick={() => {
                                    setPreviewId(null);
                                    setChatWide(true);
                                    ask(storyPrompt(s, true), s.h);
                                  }}
                                >
                                  Expand with Claw
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </article>
                      ))}
                    </div>
                    {!stories.length ? <p className="nr-emptyv">Loading today&apos;s news…</p> : null}
                  </>
                ) : null}

                {view === "stacks" ? (
                  <DiscoverStacks stacks={stacks} sort={sort} setSort={setSort} />
                ) : null}

                {view === "graph" ? (
                  <>
                    <div className="nr-head">
                      <div>
                        <span className="rx-eyebrow">Claw AI 5.0 · Stacks</span>
                        <h1>Stack Graph</h1>
                        <p>Every Stack is a bubble. Forks connect to the Stack they came from, so you can see which ideas spread.</p>
                      </div>
                    </div>
                    {stacks.length ? <StackGraph stacks={stacks} /> : <p className="nr-emptyv">Publish a Stack to see it on the graph.</p>}
                    {stacks.length ? (
                      <>
                        <h2 className="nr-h2">
                          Families <span className="rx-num">{stacks.filter((s) => !s.forkedFromId).length}</span>
                        </h2>
                        <ol className="bm-fams">
                          {stacks
                            .filter((s) => !s.forkedFromId)
                            .map((r, i) => {
                              const forks = stacks.filter((s) => s.forkedFromId === r.id).length;
                              return (
                                <li key={r.id}>
                                  <Link href={hrefForStack(r.slug)}>
                                    <span className="rx-num bm-fams__r">#{i + 1}</span>
                                    <span className="bm-fams__t">
                                      <b>{r.name}</b>
                                      <small>
                                        {forks ? `${forks} fork${forks > 1 ? "s" : ""}` : "no forks yet"} · @{r.ownerName}
                                      </small>
                                    </span>
                                    <b className="rx-num">{r.followersCount}</b>
                                  </Link>
                                </li>
                              );
                            })}
                        </ol>
                      </>
                    ) : null}
                  </>
                ) : null}

                {view === "following" ? (
                  <>
                    <div className="nr-head">
                      <div>
                        <span className="rx-eyebrow">Claw AI 5.0 · Following</span>
                        <h1>Following</h1>
                        <p>Every news source and Stack you follow, in one place.</p>
                      </div>
                    </div>
                    {!authenticated ? <p className="nr-emptyv">Log in to see sources and Stacks you follow.</p> : null}
                    <div className="nr-tools">
                      <div className="rx-seg" role="group" aria-label="Show">
                        {(
                          [
                            ["all", "All"],
                            ["src", "News sources"],
                            ["stack", "Stacks"],
                          ] as const
                        ).map(([k, l]) => (
                          <button key={k} type="button" className={`rx-seg__item${followTab === k ? " is-active" : ""}`} aria-pressed={followTab === k} onClick={() => setFollowTab(k)}>
                            {l}{" "}
                            <span className="rx-num">
                              {k === "all" ? following.sources.length + following.stacks.length : k === "src" ? following.sources.length : following.stacks.length}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {followTab !== "stack" ? (
                      <section className="fl-s">
                        <h2 className="nr-h2">
                          News sources <span className="rx-num">{following.sources.length}</span>
                        </h2>
                        {following.sources.length ? (
                          <ul className="fl-l">
                            {following.sources.map((src) => {
                              const storiesToday = (feed?.stories ?? []).filter((s) => s.src === src);
                              return (
                                <li key={src} className="fl-r">
                                  <button type="button" className="fl-r__m" onClick={() => go("news")}>
                                    <span className="fl-r__t">
                                      <b>{src}</b>
                                      <small>
                                        {storiesToday.length} {storiesToday.length === 1 ? "story" : "stories"} today
                                        {storiesToday[0] ? ` · ${storiesToday[0].h}` : ""}
                                      </small>
                                    </span>
                                  </button>
                                  <button type="button" className="nc__fol nc__fol--l is-on" onClick={() => followSource(src, false)}>
                                    Following
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <>
                            <p className="fl-none">You don&apos;t follow any news sources yet. Start with one of these:</p>
                            <ul className="fl-l">
                              {[...new Set((feed?.stories ?? []).map((s) => s.src))].slice(0, 3).map((src) => (
                                <li key={src} className="fl-r">
                                  <span className="fl-r__t">
                                    <b>{src}</b>
                                  </span>
                                  <button type="button" className="nc__fol nc__fol--l" onClick={() => followSource(src, true)}>
                                    Follow
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </section>
                    ) : null}
                    {followTab !== "src" ? (
                      <section className="fl-s">
                        <h2 className="nr-h2">
                          Stacks <span className="rx-num">{following.stacks.length}</span>
                        </h2>
                        {following.stacks.length ? (
                          <ul className="fl-l">
                            {[...following.stacks]
                              .sort((a, b) => Number(!!b.hasNew) - Number(!!a.hasNew))
                              .map((s) => (
                                <li key={s.id} className={`fl-r${s.hasNew ? " fl-r--new" : ""}`}>
                                  <Link className="fl-r__m" href={hrefForStack(s.slug)}>
                                    <span className="fl-r__t">
                                      <b>
                                        {s.name}
                                        {s.hasNew ? <span className="fl-dot" aria-label="New update" /> : null}
                                      </b>
                                      <small>
                                        @{s.ownerName} · Updated {rel(s.updatedAt)}
                                      </small>
                                      {s.hasNew ? (
                                        <span className="fl-upd">
                                          <b>New update:</b> {s.lastUpdateTitle}
                                        </span>
                                      ) : null}
                                    </span>
                                  </Link>
                                  <button
                                    type="button"
                                    className="nc__fol nc__fol--l is-on"
                                    onClick={async () => {
                                      if (!userId) return;
                                      await fetch(`/api/stacks/${s.slug}/follow`, {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ userId, follow: false }),
                                      });
                                      setFollowing((prev) => ({ ...prev, stacks: prev.stacks.filter((x) => x.id !== s.id) }));
                                    }}
                                  >
                                    Following
                                  </button>
                                </li>
                              ))}
                          </ul>
                        ) : (
                          <>
                            <p className="fl-none">You don&apos;t follow any Stacks yet. Top performers right now:</p>
                            <ul className="fl-l">
                              {stacks.slice(0, 3).map((s) => (
                                <li key={s.id} className="fl-r">
                                  <Link className="fl-r__m" href={hrefForStack(s.slug)}>
                                    <span className="fl-r__t">
                                      <b>{s.name}</b>
                                      <small>@{s.ownerName}</small>
                                    </span>
                                  </Link>
                                  <button
                                    type="button"
                                    className="nc__fol nc__fol--l"
                                    onClick={() =>
                                      needLogin("Log in to follow this Stack", async () => {
                                        await fetch(`/api/stacks/${s.slug}/follow`, {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({ userId, follow: true }),
                                        });
                                        setFollowing((prev) => ({ ...prev, stacks: [...prev.stacks, { ...s, following: true }] }));
                                      })
                                    }
                                  >
                                    Follow
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </section>
                    ) : null}
                  </>
                ) : null}

                {view === "mine" ? (
                  <>
                    <div className="nr-head">
                      <div>
                        <span className="rx-eyebrow">Claw AI 5.0 · Creator</span>
                        <h1>My Stacks</h1>
                        <p>Your Stacks, how they perform, and the referral fees and revenue share you earn when other traders trade through them.</p>
                      </div>
                      {authenticated ? (
                        <Link className="rx-btn rx-btn--primary" href={STACK_STUDIO_HREF}>
                          Create a Stack
                        </Link>
                      ) : null}
                    </div>
                    {!authenticated ? (
                      <div className="rx-raised mn-out">
                        <h2 className="nr-h2">Log in to see your Stacks</h2>
                        <p className="rx-small">Your published Stacks, their performance and the rewards you earn when other traders trade through them show here.</p>
                        <div className="mn-out__acts">
                          <button type="button" className="rx-btn rx-btn--primary" onClick={() => login()}>
                            Log in
                          </button>
                          <Link className="rx-btn rx-btn--secondary" href={STACK_STUDIO_HREF}>
                            Create a Stack
                          </Link>
                        </div>
                      </div>
                    ) : authenticated && !mine ? (
                      <p className="nr-emptyv">Loading your Stacks…</p>
                    ) : (
                      <>
                        <div className="mn-kpis">
                          <div className="mn-kpi mn-kpi--gold rx-raised">
                            <span className="rx-eyebrow">Rewards earned</span>
                            <b className="rx-num">${(mine?.rewards.earned ?? 0).toFixed(2)}</b>
                            <span className="rx-small">Referral fees + revenue share</span>
                            <button type="button" className="rx-btn rx-btn--primary rx-btn--s" onClick={() => setClaimOpen(true)}>
                              Claim ${(mine?.rewards.available ?? 0).toFixed(2)}
                            </button>
                          </div>
                          <div className="mn-kpi rx-raised">
                            <span className="rx-eyebrow">This month</span>
                            <b className="rx-num">${(mine?.rewards.thisMonth ?? 0).toFixed(2)}</b>
                          </div>
                          <div className="mn-kpi rx-raised">
                            <span className="rx-eyebrow">Followers</span>
                            <b className="rx-num">{mine?.rewards.followers ?? 0}</b>
                          </div>
                          <div className="mn-kpi rx-raised">
                            <span className="rx-eyebrow">Forks of your Stacks</span>
                            <b className="rx-num">{mine?.rewards.forks ?? 0}</b>
                            <span className="rx-small">Forks link back to you</span>
                          </div>
                        </div>
                        <div className="mn-cols">
                          <section>
                            <h2 className="nr-h2">Your Stacks</h2>
                            <div className="sc-grid sc-grid--mine">
                              {(mine?.stacks ?? []).map((s) => (
                                <StackCard key={s.id} s={s} />
                              ))}
                              <Link className="sc sc--new" href={STACK_STUDIO_HREF}>
                                <b>New Stack</b>
                                <span>Pick markets, write the thesis, publish to /stacks</span>
                              </Link>
                            </div>
                          </section>
                        </div>
                      </>
                    )}
                  </>
                ) : null}
              </div>
            </div>
            {!chatOpen ? (
              <div className="nr-dock" id="dock">
                <div className="composer-wrap">
                  <ChatInput
                    onSendMessage={(message) => ask(message)}
                    isLoading={chat.busy}
                    prefillText={prefill}
                    marketMode={marketMode}
                    onMarketModeChange={setMarketMode}
                    disabled={!authenticated}
                    disabledPlaceholder="Sign in to chat"
                    newsroom
                    onHistory={() => router.push("/claw-v5/library")}
                  />
                </div>
              </div>
            ) : null}
          </main>

          <aside className="nr-side" aria-label="Markets and top Stacks">
            <section className="rx-raised nr-box">
              <div className="nr-box__h">
                <h2>Top Stacks</h2>
                <a
                  href="/claw-v5?view=stacks"
                  onClick={(e) => {
                    e.preventDefault();
                    go("stacks");
                  }}
                >
                  See all
                </a>
              </div>
              {stacks.length ? (
                <ol className="nr-tops">
                  {stacks.slice(0, 4).map((s, i) => {
                    const theme = STACK_THEME_TOKENS[s.theme] ?? STACK_THEME_TOKENS.raptor;
                    return (
                      <li key={s.id}>
                        <Link href={hrefForStack(s.slug)} style={{ ["--ac" as string]: s.accent || "#FFB800" }}>
                          <span className="nr-tops__c sc__cover--gold">
                            <span
                              className="sc__thumb"
                              aria-hidden="true"
                              style={{
                                ["--mb" as string]: theme.bg,
                                ["--mp" as string]: theme.panel,
                                ["--ma" as string]: theme.accent,
                                ["--mu" as string]: theme.up,
                                ["--md" as string]: theme.down,
                                ["--ml" as string]: theme.line,
                              }}
                            >
                              {s.layout.slice(0, 8).map((w) => (
                                <i key={w.id} style={{ ["--w" as string]: w.w, ["--h" as string]: w.h }} data-t={w.t} />
                              ))}
                            </span>
                            <b className="rx-num">{i + 1}</b>
                          </span>
                          <span className="nr-tops__t">
                            <b>
                              {s.name}
                              {s.approved ? " ✓" : ""}
                            </b>
                            <span>
                              @{s.ownerName} · {kfmt(s.followersCount)}
                            </span>
                          </span>
                          <span className="nr-tops__p rx-num">
                            <b>{kfmt(s.followersCount)}</b>
                            <small>followers</small>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="nr-box__empty">Publish a Stack to rank here.</p>
              )}
            </section>
            {view === "news" ? (
              <>
                <section className="rx-raised nr-box">
                  <div className="nr-box__h">
                    <h2>Moving on the news</h2>
                  </div>
                  <ul className="nr-mov">
                    {(feed?.stories ?? [])
                      .filter((s) => s.m)
                      .slice(0, 5)
                      .map((s) => (
                        <li key={s.id}>
                          <a
                            href={`#n-${s.id}`}
                            onClick={(e) => {
                              e.preventDefault();
                              jumpStory(s.id);
                            }}
                          >
                            <span>{s.m?.question}</span>
                            <span className="rx-num">
                              {s.m?.yesCents}%
                              <small>{venueName(s.m?.provider ?? "polymarket")}</small>
                            </span>
                          </a>
                          <i style={{ width: `${s.m?.yesCents ?? 0}%` }} />
                        </li>
                      ))}
                  </ul>
                </section>
                <section className="rx-raised nr-box">
                  <div className="nr-box__h">
                    <h2>Market pulse</h2>
                    <span className="rx-small">24h</span>
                  </div>
                  <ul className="nr-pulse">
                    {(feed?.movers ?? []).map((t, i) => {
                      const logo = tokenLogo(t.symbol);
                      const up = (t.changePct ?? 0) >= 0;
                      return (
                        <li key={t.symbol}>
                          {logo ? (
                            <img className="nr-pulse__logo" src={logo} width={26} height={26} alt="" />
                          ) : (
                            <span className="nr-av nr-pulse__logo">{t.symbol.slice(0, 1)}</span>
                          )}
                          <span className="nr-pulse__t">
                            <b>{t.symbol}</b>
                            <span>{t.name}</span>
                          </span>
                          <Spark seed={i} up={up} />
                          <span className="rx-num">
                            <b>{t.priceUsd != null ? `$${t.priceUsd.toFixed(2)}` : "—"}</b>
                            <small className={up ? "is-up" : "is-down"}>{pctLbl(t.changePct)}</small>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              </>
            ) : null}
          </aside>

          {chatOpen ? (
            <section className="nr-chat claw-main" aria-label="Claw AI conversation">
              <div className="nr-chat__head">
                <span className="claw-mark">
                  <img className="claw-ico" src="/images/claw-logo-96.webp" width={18} height={18} alt="" />
                </span>
                <div className="nr-chat__title">
                  <b>Claw</b>
                  <span>{chatAbout}</span>
                </div>
                <button
                  type="button"
                  className="rx-icon-btn rx-icon-btn--s"
                  onClick={() => {
                    setChatId(null);
                    chat.reset();
                    setChatAbout("Ask about today's news");
                  }}
                  aria-label="New chat"
                >
                  +
                </button>
                <button type="button" className="rx-icon-btn rx-icon-btn--s nr-chat__wide" onClick={() => setChatWide((v) => !v)} aria-label="Widen chat">
                  ↔
                </button>
                {chat.messages.some((m) => m.role === "assistant" && m.content) ? (
                  <button
                    type="button"
                    className="rx-icon-btn rx-icon-btn--s"
                    aria-label="Copy answer"
                    onClick={() => {
                      const last = [...chat.messages].reverse().find((m) => m.role === "assistant" && m.content);
                      if (last) void navigator.clipboard.writeText(last.content);
                    }}
                  >
                    ⎘
                  </button>
                ) : null}
                {chatId ? (
                  <Link className="rx-btn rx-btn--secondary rx-btn--s" href={`/claw-v5/${chatId}`}>
                    Open full chat
                  </Link>
                ) : null}
                <button type="button" className="rx-icon-btn rx-icon-btn--s" onClick={() => setChatOpen(false)} aria-label="Close chat">
                  ✕
                </button>
              </div>
              <div className="claw-scroll">
                <div className="claw-col">
                  {!chat.messages.length ? (
                    <div className="claw-empty nr-chat__empty">
                      <p className="nr-chat__lead">Ask anything about the news. Claw reads the headline, the market and the order book, then answers here while the news stays in view.</p>
                    </div>
                  ) : (
                    <div className="claw-thread">
                      {chat.messages.map((m) => (
                        <Message key={m.uiKey || m.id} message={m} isStreaming={chat.busy && m.role === "assistant" && m === chat.messages[chat.messages.length - 1]} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="nr-chat__dock">
                <ChatInput
                  onSendMessage={(message) => ask(message, chatAbout)}
                  isLoading={chat.busy}
                  marketMode={marketMode}
                  onMarketModeChange={setMarketMode}
                  disabled={!authenticated}
                  disabledPlaceholder="Sign in to chat"
                  newsroom
                  onHistory={() => router.push("/claw-v5/library")}
                />
              </div>
            </section>
          ) : null}
        </div>
      </div>
      <Footer />

      {loginNeed ? (
        <div className="rx-nr-login" role="dialog" aria-label={loginNeed}>
          <div className="rx-nr-login__card">
            <h2>{loginNeed}</h2>
            <p>1-click trade and Stack actions need a RaptorX account.</p>
            <button
              type="button"
              className="rx-btn rx-btn--primary"
              onClick={() => {
                login();
                setLoginNeed(null);
              }}
            >
              Log in and continue
            </button>
            <button type="button" className="rx-btn rx-btn--secondary" onClick={() => setLoginNeed(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {story ? (
        <div className="rx-nr-modal" onClick={() => setStory(null)}>
          <div className="rx-nr-modal__card nrm nrm--story" onClick={(e) => e.stopPropagation()}>
            <div className="rx-nr-modal__head">
              <div>
                <h2>Story details</h2>
              </div>
              <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Close" onClick={() => setStory(null)}>
                ✕
              </button>
            </div>
            {story.img ? <img className="st-img" src={story.img} alt="" /> : null}
            <div className="nc__meta">
              <button type="button" className="nc__src" onClick={() => { setStory(null); setSrcPop(story.src); }}>
                {story.src}
              </button>
              <button type="button" className={`nc__fol${following.sources.includes(story.src) ? " is-on" : ""}`} onClick={() => followSource(story.src, !following.sources.includes(story.src))}>
                {following.sources.includes(story.src) ? "Following" : "Follow"}
              </button>
              <span>{story.time}</span>
              <span className="nc__cat">{topicLabel(story.cat)}</span>
            </div>
            <h3 className="st-h">{story.h}</h3>
            <p className="st-s">{plainNewsText(story.s)}</p>
            <section className="st-brief">
              <span className="st-brief__h">
                <img className="claw-ico" src="/images/claw-logo-96.webp" width={18} height={18} alt="" />
                <b>Claw brief</b>
                <small>from the story, its markets and order books</small>
              </span>
              {story.r[0] ? <p>{plainNewsText(story.r[0])}</p> : null}
              {story.r.length > 1 ? (
                <ul>
                  {story.r.slice(1).map((line) => (
                    <li key={line}>{plainNewsText(line)}</li>
                  ))}
                </ul>
              ) : null}
              <div className="nc__rep-acts">
                <button
                  type="button"
                  className="rx-btn rx-btn--claw rx-btn--s"
                  onClick={() => {
                    const current = story;
                    setStory(null);
                    setChatWide(true);
                    ask(storyPrompt(current, true), current.h);
                  }}
                >
                  Expand with Claw
                </button>
              </div>
            </section>
            {story.m ? (
              <>
                <span className="rx-eyebrow">Internet Markets in this story</span>
                <div className="nc__mk">
                  <button type="button" className="nc__mq" onClick={() => { setStory(null); setMktPop(story.m); }}>
                    <span className="nr-mk-ico">⏱</span>
                    <span>
                      <b>{story.m.question}</b>
                      <span className="rx-small">
                        {venueName(story.m.provider)} · {story.m.volume} · {story.m.ends}
                      </span>
                    </span>
                  </button>
                  <div className="nc__prob">
                    <i style={{ width: `${story.m.yesCents}%` }} />
                  </div>
                  <div className="nr-yn">
                    <button type="button" className="rx-yes" onClick={() => needLogin("Log in to place this trade", () => router.push(story.m!.href))}>
                      Yes <span className="rx-num">{story.m.yesCents}¢</span>
                    </button>
                    <button type="button" className="rx-no" onClick={() => needLogin("Log in to place this trade", () => router.push(story.m!.href))}>
                      No <span className="rx-num">{100 - story.m.yesCents}¢</span>
                    </button>
                  </div>
                </div>
              </>
            ) : null}
            {story.p.length ? (
              <div className="nc__more">
                {story.p.map((m) => (
                  <div key={`${m.provider}-${m.id}`} className="nc__mx">
                    <button type="button" className="nc__mxq" onClick={() => { setStory(null); setMktPop(m); }}>
                      <b>{m.question}</b>
                      <span className="rx-small">{venueName(m.provider)}</span>
                    </button>
                    <span className="rx-num nc__mxy">{m.yesCents}%</span>
                    <div className="nr-yn">
                      <button type="button" className="rx-yes" onClick={() => needLogin("Log in to place this trade", () => router.push(m.href))}>
                        Yes
                      </button>
                      <button type="button" className="rx-no" onClick={() => needLogin("Log in to place this trade", () => router.push(m.href))}>
                        No
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {story.crypto.length || story.stocks.length ? (
              <div className="nr-toks nr-toks--g">
                {story.crypto.length ? (
                  <div className="nr-tgrp">
                    <span className="nr-tg">Crypto</span>
                    <div className="nr-tgrp__l">
                      {story.crypto.map((t) => (
                        <span key={t.symbol} className="nr-tok">
                          <button type="button" className="nr-tok__n" onClick={() => { setStory(null); setTokPop(t); }}>
                            <b>{t.symbol}</b>
                          </button>
                          <span className="rx-num">{t.priceUsd != null ? `$${t.priceUsd.toFixed(2)}` : "—"}</span>
                          {t.changePct != null ? <span className={`rx-num ${t.changePct >= 0 ? "is-up" : "is-down"}`}>{t.changePct.toFixed(1)}%</span> : null}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {story.stocks.length ? (
                  <div className="nr-tgrp">
                    <span className="nr-tg">Stocks</span>
                    <div className="nr-tgrp__l">
                      {story.stocks.map((t) => (
                        <span key={t.symbol} className="nr-tok">
                          <b>{t.symbol}</b>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="nc__acts">
              <a className="nc__act" href={story.url} target="_blank" rel="noreferrer">
                Open source
              </a>
              <button type="button" className="nc__act" onClick={() => needLogin("Log in to add these markets to a Stack", () => { setStory(null); setAddStory(story); })}>
                Add markets to a Stack
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {srcPop ? (
        <div className="rx-nr-modal" onClick={() => setSrcPop(null)}>
          <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
            <h2>{srcPop}</h2>
            <p>Stories from this publisher today.</p>
            <ul>
              {(feed?.stories ?? [])
                .filter((s) => s.src === srcPop)
                .map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="nc__h"
                      onClick={() => {
                        setSrcPop(null);
                        setStory(s);
                      }}
                    >
                      {s.h}
                    </button>
                  </li>
                ))}
            </ul>
            <button type="button" className="rx-btn rx-btn--secondary" onClick={() => followSource(srcPop, !following.sources.includes(srcPop))}>
              {following.sources.includes(srcPop) ? "Following" : "Follow"}
            </button>
          </div>
        </div>
      ) : null}

      {mktPop ? (
        <div className="rx-nr-modal" onClick={() => setMktPop(null)}>
          <div className="rx-nr-modal__card nrm nrm--mp" onClick={(e) => e.stopPropagation()}>
            <div className="rx-nr-modal__head">
              <div>
                <h2>Prediction market</h2>
                <p>
                  Vol {mktPop.volume} · ends {mktPop.ends}
                </p>
              </div>
              <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Close" onClick={() => setMktPop(null)}>
                ✕
              </button>
            </div>
            <div className="mp-q">
              <span className="nr-mk-ico nr-mk-ico--l">⏱</span>
              <h3>{mktPop.question}</h3>
            </div>
            <div className="mp-k">
              <span>
                <b className="rx-num">{mktPop.yesCents}%</b>
                <small>chance</small>
              </span>
              <span className="rx-small">{venueName(mktPop.provider)}</span>
            </div>
            <div className="nc__prob">
              <i style={{ width: `${mktPop.yesCents}%` }} />
            </div>
            <div className="mp-yn">
              <button type="button" className="rx-yes rx-yes--l" onClick={() => needLogin("Log in to place this trade", () => router.push(mktPop.href))}>
                Buy Yes <span className="rx-num">{mktPop.yesCents}¢</span>
              </button>
              <button type="button" className="rx-no rx-no--l" onClick={() => needLogin("Log in to place this trade", () => router.push(mktPop.href))}>
                Buy No <span className="rx-num">{100 - mktPop.yesCents}¢</span>
              </button>
            </div>
            <div className="mp-acts">
              <button
                type="button"
                className="nc__act nc__act--claw"
                onClick={() => {
                  const q = mktPop.question;
                  const yes = mktPop.yesCents;
                  const venue = venueName(mktPop.provider);
                  setMktPop(null);
                  ask(`What should I know before trading ${q}? ${venue} prices Yes at ${yes}¢.`, q);
                }}
              >
                Ask Claw
              </button>
              <Link className="nc__act" href={mktPop.href}>
                Open on {venueName(mktPop.provider)}
              </Link>
            </div>
            {(() => {
              const linked = (feed?.stories ?? []).find((s) => s.m?.id === mktPop.id || s.p.some((m) => m.id === mktPop.id));
              return linked ? (
                <button type="button" className="mp-story" onClick={() => { setMktPop(null); setStory(linked); }}>
                  {linked.img ? <img src={linked.img} alt="" /> : null}
                  <span>
                    <small>Linked story · {linked.src}</small>
                    <b>{linked.h}</b>
                  </span>
                </button>
              ) : null;
            })()}
          </div>
        </div>
      ) : null}

      {tokPop ? (
        <div className="rx-nr-modal" onClick={() => setTokPop(null)}>
          <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
            <h2>
              {tokPop.symbol} · {tokPop.name}
            </h2>
            <p>
              {tokPop.priceUsd != null ? `$${tokPop.priceUsd.toFixed(2)}` : "Price unavailable"}
              {tokPop.changePct != null ? ` · ${tokPop.changePct.toFixed(1)}%` : ""}
            </p>
            <div className="nr-yn">
              <button
                type="button"
                className="nr-tok__b"
                onClick={() =>
                  needLogin("Log in to place this trade", () => {
                    setTokPop(null);
                    setTokenBuy(tokPop);
                  })
                }
              >
                Buy ${amt}
              </button>
              <button
                type="button"
                className="nr-tok__s"
                onClick={() => needLogin("Log in to place this trade", () => router.push(tokPop.address ? hrefForExchange({ to: tokPop.address }) : "/exchange"))}
              >
                Sell
              </button>
            </div>
            <Link className="rx-btn rx-btn--secondary" href={tokPop.address ? hrefForExchange({ to: tokPop.address }) : "/exchange"}>
              Open chart
            </Link>
          </div>
        </div>
      ) : null}

      {tokenBuy ? (
        <div className="rx-nr-modal" onClick={() => setTokenBuy(null)}>
          <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
            <h2>Buy {tokenBuy.symbol}</h2>
            <p className="rx-small">1-click amount: ${amt}</p>
            <QuickBuy tokenAddress={tokenBuy.address} symbol={tokenBuy.symbol} onCustom={() => router.push(hrefForExchange({ to: tokenBuy.address }))} />
          </div>
        </div>
      ) : null}

      {addStory ? (
        <AddToStackModal
          story={addStory}
          stacks={(mine?.stacks ?? []).filter((s) => s.ownerId === userId)}
          userId={userId}
          onClose={() => setAddStory(null)}
          onAdded={() => {
            void fetch(`/api/stacks/mine?userId=${userId}`)
              .then((r) => r.json())
              .then((d) => (d?.stacks ? setMine(d) : undefined));
          }}
        />
      ) : null}

      {claimOpen ? (
        <div className="rx-nr-modal" onClick={() => setClaimOpen(false)}>
          <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
            <h2>Claim rewards</h2>
            <p>Available: ${(mine?.rewards.available ?? 0).toFixed(2)}</p>
            <button
              type="button"
              className="rx-btn rx-btn--primary"
              onClick={async () => {
                await fetch("/api/stacks/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId }) });
                setClaimOpen(false);
                const res = await fetch(`/api/stacks/mine?userId=${userId}`);
                const data = await res.json();
                if (data?.stacks) setMine(data);
              }}
            >
              Claim
            </button>
          </div>
        </div>
      ) : null}

      <PaywallModal open={!!chat.paywall} onClose={chat.clearPaywall} context="claw" limitCode={chat.paywall} />
    </div>
  );
}

function isNewStack(s: StackRecord) {
  return !!(s.publishedAt && Date.now() - new Date(s.publishedAt).getTime() < 7 * 864e5);
}

function StackCard({ s, rank }: { s: StackRecord; rank?: number }) {
  const theme = STACK_THEME_TOKENS[s.theme] ?? STACK_THEME_TOKENS.raptor;
  return (
    <Link className={`sc${s.approved ? " sc--appr" : ""}`} href={hrefForStack(s.slug)} style={{ ["--ac" as string]: s.accent || "#FFB800" }}>
      <span className="sc__cover sc__cover--gold">
        {s.coverImg ? <img src={s.coverImg} alt="" /> : <i />}
      </span>
      <span className="sc__thumb" aria-hidden="true" style={{ ["--mb" as string]: theme.bg, ["--mp" as string]: theme.panel, ["--ma" as string]: theme.accent, ["--mu" as string]: theme.up, ["--md" as string]: theme.down, ["--ml" as string]: theme.line }}>
        {s.layout.slice(0, 8).map((w) => (
          <i key={w.id} style={{ ["--w" as string]: w.w, ["--h" as string]: w.h }} data-t={w.t} />
        ))}
        <em>{theme.name}</em>
      </span>
      <span className="sc__shine" />
      <span className="sc__top">
        {rank ? <span className="sc__rank rx-num">#{rank}</span> : null}
        {isNewStack(s) ? <span className="sc__new">New</span> : null}
        {s.tag ? <span className="sc__tag">{s.tag}</span> : null}
        {s.approved ? <span className="nr-appr">Approved</span> : null}
      </span>
      <span className="sc__name">{s.name}</span>
      <span className="sc__by">@{s.ownerName}</span>
      <span className="sc__sum">{s.thesis || s.why}</span>
      <span className="sc__foot rx-num">
        <span>{s.followersCount} followers</span>
        <span>{s.forksCount} forks</span>
        <span>{s.items.length} positions</span>
        <span className="sc__upd">Updated {rel(s.updatedAt)}</span>
      </span>
    </Link>
  );
}

function DiscoverStacks({
  stacks,
  sort,
  setSort,
}: {
  stacks: StackRecord[];
  sort: string;
  setSort: (s: string) => void;
}) {
  const fresh = stacks.filter(isNewStack);
  const rest = stacks.filter((s) => !isNewStack(s));
  const approved = rest.filter((s) => s.approved);
  const others = rest.filter((s) => !s.approved);
  return (
    <>
      <div className="nr-head">
        <div>
          <span className="rx-eyebrow">Claw AI 5.0 · Stacks</span>
          <h1>Discover Stacks</h1>
          <p>Mini-terminals built by traders. Follow their convictions, trade, or fork a Stack.</p>
        </div>
        <Link className="rx-btn rx-btn--primary" href={STACK_STUDIO_HREF}>
          Create a Stack
        </Link>
      </div>
      <div className="nr-tools">
        <div className="rx-seg" role="group" aria-label="Sort Stacks">
          {[
            ["top", "Top performing"],
            ["followed", "Most followed"],
            ["forked", "Most forked"],
            ["newest", "Newest"],
          ].map(([id, label]) => (
            <button key={id} type="button" className={`rx-seg__item${sort === id ? " is-active" : ""}`} aria-pressed={sort === id} onClick={() => setSort(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {sort === "top" ? (
        <>
          {fresh.length ? (
            <>
              <h2 className="nr-h2 nr-h2--new">
                Just published <span className="rx-num">{fresh.length}</span>
              </h2>
              <div className="sc-grid">
                {fresh.map((s) => (
                  <StackCard key={s.id} s={s} />
                ))}
              </div>
            </>
          ) : null}
          <h2 className="nr-h2 nr-h2--appr">
            Approved Creators <span className="rx-num">{approved.length}</span>
          </h2>
          <div className="sc-grid">
            {approved.map((s, i) => (
              <StackCard key={s.id} s={s} rank={i + 1} />
            ))}
          </div>
          <h2 className="nr-h2 nr-h2--all">
            All Stacks <span className="rx-num">{others.length}</span>
          </h2>
          <div className="sc-grid">
            {others.map((s, i) => (
              <StackCard key={s.id} s={s} rank={i + 1} />
            ))}
            <Link className="sc sc--new" href={STACK_STUDIO_HREF}>
              <b>Create a Stack</b>
              <span>Publish your own research and trading terminal.</span>
            </Link>
          </div>
        </>
      ) : (
        <div className="sc-grid">
          {stacks.map((s, i) => (
            <StackCard key={s.id} s={s} rank={sort === "newest" ? undefined : i + 1} />
          ))}
          <Link className="sc sc--new" href={STACK_STUDIO_HREF}>
            <b>Create a Stack</b>
            <span>Publish your own research and trading terminal.</span>
          </Link>
        </div>
      )}
    </>
  );
}

function AddToStackModal({
  story,
  stacks,
  userId,
  onClose,
  onAdded,
}: {
  story: NewsStory;
  stacks: StackRecord[];
  userId: string;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([...(story.m ? [story.m.question] : []), ...story.crypto.map((t) => t.symbol)]);
  const [target, setTarget] = useState(stacks[0]?.slug || "new");
  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  return (
    <div className="rx-nr-modal" onClick={onClose}>
      <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
        <h2>Add markets to a Stack</h2>
        <p>What to add</p>
        {story.m ? (
          <label>
            <input type="checkbox" checked={picked.includes(story.m.question)} onChange={() => toggle(story.m!.question)} /> {story.m.question}
          </label>
        ) : null}
        {story.crypto.map((t) => (
          <label key={t.symbol}>
            <input type="checkbox" checked={picked.includes(t.symbol)} onChange={() => toggle(t.symbol)} /> {t.symbol}
          </label>
        ))}
        <p>Add to</p>
        {stacks.map((s) => (
          <label key={s.slug}>
            <input type="radio" name="stack" checked={target === s.slug} onChange={() => setTarget(s.slug)} /> {s.name}
          </label>
        ))}
        <label>
          <input type="radio" name="stack" checked={target === "new"} onChange={() => setTarget("new")} /> Create a new Stack
        </label>
        <button
          type="button"
          className="rx-btn rx-btn--primary"
          onClick={async () => {
            const items = [
              ...(story.m && picked.includes(story.m.question) ? [{ kind: "m" as const, question: story.m.question, href: story.m.href, yesCents: story.m.yesCents }] : []),
              ...story.crypto.filter((t) => picked.includes(t.symbol)).map((t) => ({ kind: "t" as const, symbol: t.symbol, address: t.address })),
            ];
            if (target === "new") {
              const res = await fetch("/api/stacks", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId, name: story.h.slice(0, 40), items: uniqueStackItems(items), template: "prediction" }),
              });
              const data = await res.json();
              if (data?.stack?.slug) router.push(`${STACK_STUDIO_HREF}?edit=${data.stack.slug}`);
              return;
            }
            const current = stacks.find((s) => s.slug === target);
            await fetch(`/api/stacks/${target}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ userId, items: uniqueStackItems([...(current?.items ?? []), ...items]) }),
            });
            onAdded?.();
            onClose();
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}
