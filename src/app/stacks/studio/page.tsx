"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CLAW_STACKS_HREF, hrefForStack } from "@/lib/appRoutes";
import { NEWS_TOPICS } from "@/lib/newsroom/types";
import { publishChecks, slugify, STACK_TEMPLATES, STACK_THEMES, STACK_WIDGETS, type StackItem, type StackWidget, type StackWidgetType } from "@/lib/stacks/catalog";
import type { StackRecord } from "@/lib/stacks/server";
import { parseTheme } from "@/lib/stacks/theme";
import { StackTerminal } from "@/components/stacks/StackTerminal";
import { useRaptorUser } from "@/app/claw-v5/_components/newsroom/useRaptorUser";

type Tab = "templates" | "widgets" | "theme" | "content" | "research";

const GROUPS: [string, StackWidgetType[]][] = [
  ["Trade", ["chart", "ticket", "watchlist", "movers"]],
  ["Markets", ["markets", "news"]],
  ["Portfolio", ["positions", "performance", "allocation"]],
  ["Story", ["header", "research", "claw", "text", "image"]],
];

const TAB_LABEL: Record<Tab, string> = {
  templates: "Templates",
  widgets: "Widgets",
  theme: "Theme",
  content: "Details",
  research: "Research",
};

function StudioInner() {
  const router = useRouter();
  const params = useSearchParams();
  const edit = params.get("edit");
  const fork = params.get("fork");
  const { authenticated, login, userId } = useRaptorUser();
  const [tab, setTab] = useState<Tab>("templates");
  const [panelOpen, setPanelOpen] = useState(true);
  const [device, setDevice] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [name, setName] = useState("Untitled Stack");
  const [slugDraft, setSlugDraft] = useState("");
  const [thesis, setThesis] = useState("");
  const [why, setWhy] = useState("");
  const [category, setCategory] = useState("us-finance");
  const [tag, setTag] = useState("");
  const [theme, setTheme] = useState("raptor");
  const [customTheme, setCustomTheme] = useState<unknown>(null);
  const [layout, setLayout] = useState<StackWidget[]>(STACK_TEMPLATES[0].layout);
  const [items, setItems] = useState<StackItem[]>([]);
  const [slug, setSlug] = useState<string | null>(edit);
  const [saved, setSaved] = useState(false);
  const [itemDraft, setItemDraft] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pubOpen, setPubOpen] = useState(false);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [coach, setCoach] = useState<string | null>(null);
  const [status, setStatus] = useState("draft");
  const checks = useMemo(
    () => publishChecks({ name, slug: slugDraft || slug || slugify(name), thesis, why, items, layout }),
    [name, slugDraft, slug, thesis, why, items, layout],
  );
  const ready = checks.filter((c) => c.ok).length;
  const selected = layout.find((w) => w.id === selectedId) ?? null;
  const research = layout.filter((w) => w.t === "research");

  useEffect(() => {
    if (!userId) return;
    const boot = async () => {
      if (fork) {
        const res = await fetch(`/api/stacks/${fork}/fork`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId }),
        });
        const data = await res.json();
        if (data?.stack) apply(data.stack);
        return;
      }
      if (edit) {
        const res = await fetch(`/api/stacks/${edit}?userId=${userId}`);
        const data = await res.json();
        if (data?.stack) apply(data.stack);
      }
    };
    void boot();
  }, [edit, fork, userId]);

  const apply = (stack: StackRecord) => {
    setSlug(stack.slug);
    setSlugDraft(stack.slug);
    setName(stack.name);
    setThesis(stack.thesis);
    setWhy(stack.why);
    setCategory(stack.category || "us-finance");
    setTag(stack.tag);
    setTheme(stack.theme);
    setCustomTheme(stack.customTheme);
    setLayout(stack.layout);
    setItems(stack.items);
    setStatus(stack.status);
  };

  const save = async (publish = false) => {
    if (!authenticated || !userId) {
      login();
      return;
    }
    const payload = {
      userId,
      name,
      thesis,
      why,
      category,
      tag,
      theme,
      customTheme,
      layout,
      items,
      publish,
      changeNote: publish ? changeNote : undefined,
      slug: slugDraft || undefined,
    };
    if (!slug) {
      const res = await fetch("/api/stacks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data?.stack) {
        apply(data.stack);
        setSaved(true);
        if (publish) router.push(hrefForStack(data.stack.slug));
      }
      return data;
    }
    const res = await fetch(`/api/stacks/${slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data?.stack) {
      apply(data.stack);
      setSaved(true);
      if (publish) router.push(hrefForStack(data.stack.slug));
    }
    return data;
  };

  const addWidget = (t: StackWidgetType) => {
    const spec = STACK_WIDGETS.find((w) => w.t === t);
    const next: StackWidget = { id: `${t}-${Date.now()}`, t, w: spec?.w ?? 6, h: spec?.h ?? 3 };
    setLayout((prev) => [...prev, next]);
    setSelectedId(next.id);
    setTab("widgets");
  };

  const showWhere = (id: string) => {
    setPubOpen(false);
    setCoach(id);
    if (id === "name") {
      document.getElementById("ssName")?.focus();
      return;
    }
    if (id === "slug" || id === "thesis" || id === "why") {
      setTab("content");
      setPanelOpen(true);
      return;
    }
    setTab("widgets");
    setPanelOpen(true);
  };

  const preview = {
    name,
    thesis,
    why,
    theme,
    customTheme,
    layout,
    items,
    coverImg: null as string | null,
  };

  return (
    <div className="page-studio rx-studio">
      <div className={`ss${panelOpen ? " is-panel" : ""}`}>
        <header className="ss-top">
          <Link className="ss-back" href="/claw-v5?view=mine">
            Stack Studio
          </Link>
          <label className="ss-name">
            <input id="ssName" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Name your Stack" />
          </label>
          <div className="ss-dev rx-seg" role="group" aria-label="Preview size">
            {(["desktop", "tablet", "mobile"] as const).map((d) => (
              <button key={d} type="button" className={`rx-seg__item${device === d ? " is-active" : ""}`} aria-pressed={device === d} onClick={() => setDevice(d)}>
                {d}
              </button>
            ))}
          </div>
          <span className={`ss-saved${saved ? " is-on" : ""}`}>Saved</span>
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={() => void save(false)}>
            Save draft
          </button>
          <span className={`ss-ready${ready === checks.length ? " is-ok" : ""}`}>{ready === checks.length ? "Ready to publish" : `${ready} of ${checks.length} ready`}</span>
          <button type="button" className="rx-btn rx-btn--primary rx-btn--s" onClick={() => setPubOpen(true)}>
            Publish
          </button>
        </header>
        <aside className="ss-side" aria-label="Studio tools">
          <nav className="ss-tabs" role="tablist" aria-label="Studio panels">
            {(Object.keys(TAB_LABEL) as Tab[]).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  if (tab === id && panelOpen) setPanelOpen(false);
                  else {
                    setTab(id);
                    setPanelOpen(true);
                  }
                }}
              >
                {TAB_LABEL[id]}
              </button>
            ))}
          </nav>
          <div className="ss-panel" id="ssPanel">
            <div className="ss-sheet">
              <b className="ss-sheet__t">{TAB_LABEL[tab]}</b>
              <button type="button" className="rx-icon-btn rx-icon-btn--s ss-sheet__x" aria-label={`Close ${TAB_LABEL[tab]}`} onClick={() => setPanelOpen(false)}>
                ✕
              </button>
            </div>
            {tab === "templates" ? (
              <>
                <div className="ss-ph">
                  <h2>Templates</h2>
                  <p>Start from a layout, then drag, resize and restyle anything.</p>
                </div>
                <div className="ss-tpl">
                  {STACK_TEMPLATES.map((t) => (
                    <button key={t.id} type="button" className="ss-tplc" onClick={() => setLayout(t.layout)}>
                      <span className="ss-mini">
                        {t.layout.map((w) => (
                          <i key={w.id} style={{ ["--w" as string]: w.w, ["--h" as string]: w.h }} data-t={w.t} />
                        ))}
                      </span>
                      <span className="ss-tplc__t">
                        <b>{t.name}</b>
                        <small>{t.note}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {tab === "widgets" ? (
              <>
                <div className="ss-ph">
                  <h2>Widgets</h2>
                  <p>Drag a widget onto the canvas, or tap Add. Select one on the canvas to resize, move or set it up.</p>
                </div>
                {selected ? (
                  <section className={`ss-sel${coach === "widget" || coach === "trade" ? " ss-coach" : ""}`}>
                    <div className="ss-sel__h">
                      <b>{STACK_WIDGETS.find((w) => w.t === selected.t)?.name}</b>
                      <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Done" onClick={() => setSelectedId(null)}>
                        ✓
                      </button>
                    </div>
                    <div className="ss-f">
                      <span>Width</span>
                      <div className="ss-seg">
                        {[3, 4, 6, 8, 12].map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={selected.w === n ? "is-on" : ""}
                            onClick={() => setLayout((prev) => prev.map((w) => (w.id === selected.id ? { ...w, w: n } : w)))}
                          >
                            {n === 12 ? "Full" : `${n}/12`}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="ss-f">
                      <span>Height</span>
                      <div className="ss-step">
                        <button type="button" aria-label="Shorter" onClick={() => setLayout((prev) => prev.map((w) => (w.id === selected.id ? { ...w, h: Math.max(1, w.h - 1) } : w)))}>
                          −
                        </button>
                        <b>{selected.h} rows</b>
                        <button type="button" aria-label="Taller" onClick={() => setLayout((prev) => prev.map((w) => (w.id === selected.id ? { ...w, h: Math.min(10, w.h + 1) } : w)))}>
                          +
                        </button>
                      </div>
                    </div>
                    <div className="ss-sel__a">
                      <button
                        type="button"
                        className="rx-btn rx-btn--secondary rx-btn--s"
                        onClick={() => {
                          const copy = { ...selected, id: `${selected.t}-${Date.now()}` };
                          const i = layout.findIndex((w) => w.id === selected.id);
                          const next = [...layout];
                          next.splice(i + 1, 0, copy);
                          setLayout(next);
                          setSelectedId(copy.id);
                        }}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className="rx-btn rx-btn--ghost rx-btn--s ss-del"
                        onClick={() => {
                          setLayout((prev) => prev.filter((w) => w.id !== selected.id));
                          setSelectedId(null);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </section>
                ) : null}
                {GROUPS.map(([g, keys]) => (
                  <div key={g}>
                    <span className="ss-lbl">{g}</span>
                    <ul className="ss-wg">
                      {keys.map((k) => {
                        const spec = STACK_WIDGETS.find((w) => w.t === k)!;
                        const n = layout.filter((w) => w.t === k).length;
                        return (
                          <li key={k} className="ss-wt" data-palette={k}>
                            <button type="button" onClick={() => addWidget(k)} aria-label={`Add ${spec.name}`}>
                              <b>{spec.name}</b>
                              {n ? <em className="rx-num">{n}</em> : null}
                              <span className="ss-wt__add">New</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
                <p className="ss-hint">Tap New to add a widget at the end, or drag a widget on the canvas to reorder it.</p>
              </>
            ) : null}
            {tab === "theme" ? (
              <>
                <div className="ss-ph">
                  <h2>Theme</h2>
                  <p>Five ready themes, or build and upload your own.</p>
                </div>
                {Object.entries(STACK_THEMES).map(([id, t]) => (
                  <button key={id} type="button" className={`ss-tplc${theme === id ? " is-on" : ""}`} onClick={() => setTheme(id)}>
                    <span className="ss-tplc__t">
                      <b>{t.name}</b>
                      <small>{t.note}</small>
                    </span>
                  </button>
                ))}
                <label className="ss-lbl">Upload theme JSON</label>
                <input
                  type="file"
                  accept="application/json"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const parsed = parseTheme(await file.text());
                      setCustomTheme(parsed);
                      setTheme("custom");
                    } catch (err) {
                      console.error(err);
                    }
                  }}
                />
              </>
            ) : null}
            {tab === "content" ? (
              <>
                <div className="ss-ph">
                  <h2>Stack details</h2>
                  <p>Name, web address, your reasoning, and the markets and tokens behind the Stack.</p>
                </div>
                <label className={`ss-f${coach === "slug" ? " ss-coach" : ""}`}>
                  <span>Web address</span>
                  <span className="ss-url">
                    <span>/stacks/</span>
                    <input data-f="slug" value={slugDraft} maxLength={48} spellCheck={false} placeholder="your-stack" onChange={(e) => setSlugDraft(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
                  </span>
                </label>
                <label className={`ss-f${coach === "thesis" ? " ss-coach" : ""}`}>
                  <span>One-line thesis</span>
                  <textarea data-f="sum" rows={3} maxLength={160} value={thesis} onChange={(e) => setThesis(e.target.value)} placeholder="What is this Stack betting on, and why?" />
                </label>
                <label className={`ss-f ss-why${coach === "why" ? " ss-coach" : ""}`}>
                  <span>
                    Why I built this <em>required</em>
                  </span>
                  <textarea data-f="why" rows={6} maxLength={700} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="One paragraph on your thinking: what you noticed, why these markets, and what would make you change your mind." />
                  <small>{why.length}/700 · Opens your Stack, above every widget.</small>
                </label>
                <div className="ss-row ss-row--topic">
                  <label className="ss-f">
                    <span>Topic</span>
                    <select value={category} onChange={(e) => setCategory(e.target.value)}>
                      {NEWS_TOPICS.filter(([id]) => id !== "all").map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ss-f">
                    <span>Tag</span>
                    <input value={tag} maxLength={18} placeholder="e.g. Rates & BTC" onChange={(e) => setTag(e.target.value)} />
                  </label>
                </div>
                <h3 className="ss-h3">
                  Positions <span>{items.length}</span>
                </h3>
                <div className="ss-items">
                  {items.map((item, i) => (
                    <div key={`${item.kind}-${i}`} className="ss-it">
                      <span className="ss-it__n">
                        <b>{item.kind === "t" ? item.symbol : item.question}</b>
                      </span>
                      <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Remove" onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}>
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <input value={itemDraft} onChange={(e) => setItemDraft(e.target.value)} placeholder="ETH or a market question" />
                <button
                  type="button"
                  className="rx-btn rx-btn--secondary rx-btn--s"
                  onClick={() => {
                    const v = itemDraft.trim();
                    if (!v) return;
                    setItems((prev) => [...prev, v.length <= 8 && !v.includes(" ") ? { kind: "t", symbol: v.toUpperCase() } : { kind: "m", question: v }]);
                    setItemDraft("");
                  }}
                >
                  Add
                </button>
              </>
            ) : null}
            {tab === "research" ? (
              <>
                <div className="ss-ph">
                  <h2>Research</h2>
                  <p>Each Research widget has its own articles. Write and edit them right in the widget on the canvas.</p>
                </div>
                {research.length ? (
                  <ul className="ss-rlist">
                    {research.map((w, k) => (
                      <li key={w.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(w.id);
                            document.querySelector(`[data-wid="${w.id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
                          }}
                        >
                          <span>
                            <b>
                              Research{research.length > 1 ? ` ${k + 1}` : ""}
                            </b>
                            <small>{String(w.o?.text || "No articles yet")}</small>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <button type="button" className="rx-btn rx-btn--secondary rx-btn--s ss-addres" onClick={() => addWidget("research")}>
                  {research.length ? "Add another Research widget" : "Add a Research widget to the canvas"}
                </button>
                {selected?.t === "research" ? (
                  <label className="ss-f">
                    <span>Article</span>
                    <textarea
                      rows={6}
                      value={String(selected.o?.text || "")}
                      onChange={(e) => setLayout((prev) => prev.map((w) => (w.id === selected.id ? { ...w, o: { ...(w.o || {}), text: e.target.value } } : w)))}
                      placeholder="Why this market, what you expect, and what would change your mind."
                    />
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        </aside>
        <div
          className="ss-stage"
          onClick={() => {
            if (window.matchMedia("(max-width:900px)").matches) setPanelOpen(false);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const id = e.dataTransfer.getData("text/plain");
            const over = (e.target as HTMLElement).closest("[data-wid]") as HTMLElement | null;
            if (!id || !over?.dataset.wid || over.dataset.wid === id) return;
            const from = layout.findIndex((w) => w.id === id);
            const to = layout.findIndex((w) => w.id === over.dataset.wid);
            if (from < 0 || to < 0) return;
            const next = [...layout];
            const [w] = next.splice(from, 1);
            next.splice(to, 0, w);
            setLayout(next);
          }}
        >
          <div className="ss-devframe" data-dev={device}>
            <StackTerminal
              stack={preview}
              edit
              device={device}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onLayout={setLayout}
              onEditWhy={() => {
                setTab("content");
                setPanelOpen(true);
              }}
            />
          </div>
        </div>
      </div>
      {pubOpen ? (
        <div className="ss-modal">
          <div className="ss-modal__scrim" onClick={() => setPubOpen(false)} />
          <div className="ss-modal__box rx-raised" role="dialog" aria-modal="true" aria-labelledby="pubTitle">
            <h2 id="pubTitle">{status === "published" ? "Publish changes" : "Publish your Stack"}</h2>
            <div className="ss-pubu">
              <span>Your terminal goes live at</span>
              <b>/stacks/{slugDraft || slug || slugify(name)}</b>
            </div>
            <div className="ss-prog">
              <span>
                <b>
                  {ready} of {checks.length}
                </b>{" "}
                ready
              </span>
              <i style={{ ["--p" as string]: `${(ready / checks.length) * 100}%` }} />
            </div>
            <ul className="ss-chkl">
              {checks.map((c) => (
                <li key={c.id} className={`${c.ok ? "is-ok" : ""}${openCheck === c.id ? " is-open" : ""}`}>
                  <button type="button" className="ss-chk__h" disabled={c.ok} aria-expanded={openCheck === c.id} onClick={() => setOpenCheck((cur) => (cur === c.id ? null : c.id))}>
                    <span>{c.ok ? "✓" : "○"}</span>
                    <span>{c.label}</span>
                    <small>{c.ok ? "Done" : "Missing"}</small>
                  </button>
                  {!c.ok && openCheck === c.id ? (
                    <div className="ss-chk__b">
                      <p>Finish this so visitors can open a complete Stack.</p>
                      <button type="button" className="rx-btn rx-btn--primary rx-btn--s" onClick={() => showWhere(c.id)}>
                        Show me where
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {status === "published" ? (
              <label className="ss-pubnote">
                <span>
                  What changed? <small>Optional. Followers see it as an update on your Stack.</small>
                </span>
                <textarea maxLength={280} rows={2} value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder="Added NVDA, trimmed oil after the OPEC call" />
              </label>
            ) : null}
            <div className="ss-pubb">
              <button type="button" className="rx-btn rx-btn--ghost" onClick={() => setPubOpen(false)}>
                Keep editing
              </button>
              <button
                type="button"
                className="rx-btn rx-btn--primary"
                disabled={ready !== checks.length}
                onClick={() => {
                  if (!authenticated) {
                    login();
                    return;
                  }
                  void save(true);
                }}
              >
                {!authenticated ? "Log in and publish" : status === "published" ? "Publish changes" : "Publish Stack"}
              </button>
            </div>
            <Link href={CLAW_STACKS_HREF}>Back to Discover</Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function StackStudioPage() {
  return (
    <Suspense fallback={null}>
      <StudioInner />
    </Suspense>
  );
}
