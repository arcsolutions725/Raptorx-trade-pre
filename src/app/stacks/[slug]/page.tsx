"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { CLAW_NEWSROOM_HREF, CLAW_STACKS_HREF, hrefForStack, STACK_STUDIO_HREF } from "@/lib/appRoutes";
import type { StackRecord } from "@/lib/stacks/server";
import { themeOf, themeStyle } from "@/lib/stacks/theme";
import { markClawV5Prefill } from "@/lib/clawV5/scrollIntent";
import type { CSSProperties } from "react";
import { StackTerminal } from "@/components/stacks/StackTerminal";
import { useRaptorUser } from "@/app/claw-v5/_components/newsroom/useRaptorUser";
import { showSuccessNotification } from "@/components/ui/notification";

function ago(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

async function copyLink(link: string) {
  try {
    await navigator.clipboard.writeText(link);
    showSuccessNotification("Link copied", link);
  } catch {
    showSuccessNotification("Copy this link", link);
  }
}

function backLabel() {
  try {
    const last = sessionStorage.getItem("rx-last-view") || "";
    if (last.startsWith("news")) return { href: last.includes("/") ? `/claw-v5?topic=${last.split("/")[1]}` : "/claw-v5", label: "World Pulse" };
    if (last === "graph") return { href: "/claw-v5?view=graph", label: "Stack Graph" };
    if (last === "mine") return { href: "/claw-v5?view=mine", label: "My Stacks" };
    if (last === "following") return { href: "/claw-v5?view=following", label: "Following" };
    if (last === "stacks") return { href: CLAW_STACKS_HREF, label: "Discover" };
  } catch {
    /* no storage */
  }
  return { href: CLAW_STACKS_HREF, label: "Stacks" };
}

export default function StackPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const router = useRouter();
  const { authenticated, ready, login, userId } = useRaptorUser();
  const [stack, setStack] = useState<StackRecord | null>(null);
  const [mine, setMine] = useState(false);
  const [missing, setMissing] = useState(false);
  const [updTitle, setUpdTitle] = useState("");
  const [updBody, setUpdBody] = useState("");
  const [updTag, setUpdTag] = useState("");
  const [posting, setPosting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const back = useMemo(() => backLabel(), []);

  const load = () => {
    void fetch(`/api/stacks/${slug}${userId ? `?userId=${userId}` : ""}`)
      .then(async (r) => {
        if (!r.ok) {
          setMissing(true);
          return;
        }
        const data = await r.json();
        setStack(data.stack);
        setMine(!!data.mine);
      })
      .catch(() => setMissing(true));
  };

  useEffect(() => {
    if (!ready && !authenticated) return;
    if (authenticated && !userId) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, userId, ready, authenticated]);

  if (missing) {
    return (
      <div className="sx-404">
        <h1>This Stack isn&apos;t published</h1>
        <p>/stacks/{slug} doesn&apos;t exist yet, or its creator took it down.</p>
        <Link className="rx-btn rx-btn--primary" href={CLAW_STACKS_HREF}>
          Browse Stacks
        </Link>
        <Link className="rx-btn rx-btn--secondary" href={STACK_STUDIO_HREF}>
          Build your own
        </Link>
      </div>
    );
  }
  if (!stack) return <div className="sx-404">Loading Stack…</div>;

  const theme = themeOf(stack.theme, stack.customTheme);
  const link = typeof window !== "undefined" ? `${window.location.origin}${hrefForStack(stack.slug)}` : hrefForStack(stack.slug);
  const cap = typeof window !== "undefined" && window.matchMedia("(max-width:640px)").matches ? 1 : 3;
  const shown = showAll ? stack.updates : stack.updates.slice(0, cap);

  return (
    <div className={`sx${theme.glass ? " sx--glass" : ""}`} style={themeStyle(theme) as CSSProperties}>
      <header className="sx-bar">
        <button
          type="button"
          className="sx-back"
          aria-label={`Back to ${back.label}`}
          onClick={() => {
            if (typeof window !== "undefined" && window.history.length > 1 && document.referrer.includes(window.location.origin)) router.back();
            else router.push(back.href);
          }}
        >
          <span>{back.label}</span>
        </button>
        <div className="sx-id">
          <span className="sx-mark" style={{ ["--ac" as string]: stack.accent }}>
            {stack.name.slice(0, 1)}
          </span>
          <span className="sx-id__t">
            <b>{stack.name}</b>
            <small>
              @{stack.ownerName}
              {stack.approved ? " · Approved" : ""}
            </small>
          </span>
        </div>
        <button type="button" className="sx-url" onClick={() => void copyLink(link)}>
          <span>
            {typeof window !== "undefined" ? window.location.host : "raptorx.trade"}/stacks/{stack.slug}
          </span>
        </button>
        <div className="sx-acts">
          {mine ? (
            <>
              <button type="button" className="sx-btn sx-btn--ac" onClick={() => setPosting(true)}>
                Post update
              </button>
              <Link className="sx-btn" href={`${STACK_STUDIO_HREF}?edit=${stack.slug}`}>
                Edit
              </Link>
            </>
          ) : (
            <button
              type="button"
              className={`sx-btn sx-btn--ac${stack.following ? " is-on" : ""}`}
              onClick={async () => {
                if (!authenticated || !userId) {
                  login();
                  return;
                }
                await fetch(`/api/stacks/${stack.slug}/follow`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ userId, follow: !stack.following }),
                });
                load();
              }}
            >
              {stack.following ? "Following" : "Follow"}
            </button>
          )}
          <button
            type="button"
            className="sx-btn"
            onClick={async () => {
              if (!authenticated || !userId) {
                login();
                return;
              }
              const res = await fetch(`/api/stacks/${stack.slug}/fork`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId }),
              });
              const data = await res.json();
              if (data?.stack?.slug) router.push(`${STACK_STUDIO_HREF}?edit=${data.stack.slug}`);
            }}
          >
            Fork
          </button>
          <button type="button" className="sx-btn sx-btn--icon" aria-label="Share" onClick={() => void copyLink(link)}>
            Share
          </button>
        </div>
        <nav className="sx-rx" aria-label="RaptorX">
          <Link className="sx-rx__claw" href={CLAW_NEWSROOM_HREF}>
            Claw AI
          </Link>
          <Link href={CLAW_STACKS_HREF}>Stacks</Link>
        </nav>
      </header>
      <main className="sx-main">
        {stack.updates.length || mine ? (
          <section className="sx-upd" aria-labelledby="sxUpdH">
            <div className="sx-upd__h">
              <h2 id="sxUpdH">
                Updates{stack.updates.length ? <span className="sx-upd__n">{stack.updates.length}</span> : null}
              </h2>
              {stack.updates[0] ? <span className="sx-upd__ago">Updated {ago(stack.updates[0].createdAt)}</span> : null}
              {mine ? (
                <button type="button" className="sx-upd__post" onClick={() => setPosting(true)}>
                  Post update
                </button>
              ) : null}
            </div>
            {stack.updates.length ? (
              <>
                <ol className="sx-upd__l">
                  {shown.map((u, i) => (
                    <li key={u.id} className={`sx-u${i === 0 ? " sx-u--top" : ""}${mine ? " sx-u--own" : ""}`}>
                      <div className="sx-u__m">
                        <span className="sx-u__k">{u.kind === "change" ? "Stack changed" : i === 0 ? "Latest update" : "Update"}</span>
                        <time dateTime={u.createdAt}>{ago(u.createdAt)}</time>
                        {u.tag ? <span className="sx-u__tag">{u.tag}</span> : null}
                        {mine ? (
                          <button
                            type="button"
                            className={`sx-u__del${confirmDel === u.id ? " is-confirm" : ""}`}
                            aria-label={`Delete the update ${u.title}`}
                            onClick={async () => {
                              if (confirmDel !== u.id) {
                                setConfirmDel(u.id);
                                window.setTimeout(() => setConfirmDel((cur) => (cur === u.id ? null : cur)), 3000);
                                return;
                              }
                              await fetch(`/api/stacks/${stack.slug}/updates?id=${u.id}&userId=${userId}`, { method: "DELETE" });
                              setConfirmDel(null);
                              load();
                            }}
                          >
                            {confirmDel === u.id ? "Delete?" : "×"}
                          </button>
                        ) : null}
                      </div>
                      <h3>{u.title}</h3>
                      {u.body ? <p>{u.body}</p> : null}
                    </li>
                  ))}
                </ol>
                {stack.updates.length > cap ? (
                  <button type="button" className="sx-upd__more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                    {showAll ? "Show fewer" : `Show all ${stack.updates.length} updates`}
                  </button>
                ) : null}
              </>
            ) : (
              <div className="sx-upd__empty">
                <p>
                  <b>No updates yet.</b> Post a short note when you add, trim or close a position, so followers know what changed and why.
                </p>
              </div>
            )}
          </section>
        ) : null}
        <StackTerminal
          stack={stack}
          onAskClaw={(q) => {
            markClawV5Prefill(q);
            router.push("/claw-v5");
          }}
        />
      </main>
      <footer className="sx-foot">
        <span>
          Trades placed here earn <b>@{stack.ownerName}</b> referral fees and revenue share.
        </span>
        <span>
          Built with <Link href={STACK_STUDIO_HREF}>Stack Studio</Link> · Not financial advice
        </span>
      </footer>
      {posting ? (
        <div className="rx-nr-modal" onClick={() => setPosting(false)}>
          <div className="rx-nr-modal__card" onClick={(e) => e.stopPropagation()}>
            <h2>Post an update</h2>
            <p>Followers see it at the top of your Stack and on their Following page.</p>
            <label>
              Title
              <input value={updTitle} maxLength={80} onChange={(e) => setUpdTitle(e.target.value)} placeholder="Trimmed oil after insurance costs fell" />
            </label>
            <label>
              What changed and why <small>optional</small>
              <textarea value={updBody} maxLength={600} onChange={(e) => setUpdBody(e.target.value)} rows={4} placeholder="Sold a third of the crude markets at 64¢." />
            </label>
            <label>
              Tag a position <small>optional</small>
              <select value={updTag} onChange={(e) => setUpdTag(e.target.value)}>
                <option value="">No tag</option>
                {stack.items.map((item) => (
                  <option key={item.kind === "t" ? item.symbol : item.question}>{item.kind === "t" ? item.symbol : item.question}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="rx-btn rx-btn--primary"
              onClick={async () => {
                if (!updTitle.trim()) return;
                await fetch(`/api/stacks/${stack.slug}/updates`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ userId, title: updTitle, body: updBody, tag: updTag }),
                });
                setPosting(false);
                setUpdTitle("");
                setUpdBody("");
                setUpdTag("");
                load();
              }}
            >
              Post update
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
