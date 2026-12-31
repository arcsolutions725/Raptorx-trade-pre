"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CLAW_STACKS_HREF, hrefForStack } from "@/lib/appRoutes";
import { NEWS_TOPICS } from "@/lib/newsroom/types";
import { publishChecks, slugify, STACK_TEMPLATES, STACK_THEMES, STACK_WIDGETS, type StackItem, type StackThemeId, type StackWidget, type StackWidgetType } from "@/lib/stacks/catalog";
import type { StackRecord } from "@/lib/stacks/server";
import { parseTheme, STACK_THEME_TOKENS, themeOf, type StackTheme } from "@/lib/stacks/theme";
import { StackTerminal } from "@/components/stacks/StackTerminal";
import { StudioIcon, WidgetIcon } from "@/components/stacks/StudioIcons";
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

const TAB_ICON: Record<Tab, "layout" | "grid" | "palette" | "stack" | "pen"> = {
  templates: "layout",
  widgets: "grid",
  theme: "palette",
  content: "stack",
  research: "pen",
};

const PREVIEW_KEY = "rx-stack-studio-preview";

function ThemeSwatch({ theme }: { theme: StackTheme }) {
  return (
    <span
      className="ss-sw"
      style={{
        ["--b" as string]: theme.bg,
        ["--p" as string]: theme.panel,
        ["--a" as string]: theme.accent,
        ["--u" as string]: theme.up,
        ["--d" as string]: theme.down,
        ["--t" as string]: theme.text,
        ["--f" as string]: theme.head === "serif" ? "Georgia,serif" : theme.head === "mono" ? "ui-monospace,monospace" : "inherit",
        ["--r" as string]: `${Math.min(theme.radius || 0, 10)}px`,
      }}
    >
      <b>Aa</b>
      <i />
      <i />
      <i />
    </span>
  );
}

function StudioInner() {
  const router = useRouter();
  const params = useSearchParams();
  const edit = params.get("edit");
  const fork = params.get("fork");
  const previewMode = params.get("preview") === "1";
  const { authenticated, login, userId } = useRaptorUser();
  const [tab, setTab] = useState<Tab>("templates");
  const [panelOpen, setPanelOpen] = useState(true);
  const [device, setDevice] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [name, setName] = useState("");
  const [slugDraft, setSlugDraft] = useState("");
  const [thesis, setThesis] = useState("");
  const [why, setWhy] = useState("");
  const [category, setCategory] = useState("us-finance");
  const [tag, setTag] = useState("");
  const [theme, setTheme] = useState<StackThemeId>(STACK_TEMPLATES[0].theme);
  const [customTheme, setCustomTheme] = useState<unknown>(null);
  const [layout, setLayout] = useState<StackWidget[]>(STACK_TEMPLATES[0].layout);
  const [items, setItems] = useState<StackItem[]>([]);
  const [coverImg, setCoverImg] = useState<string | null>(null);
  const [accent, setAccent] = useState("#FFB800");
  const [slug, setSlug] = useState<string | null>(edit);
  const [saved, setSaved] = useState(false);
  const [itemDraft, setItemDraft] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pubOpen, setPubOpen] = useState(false);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [coach, setCoach] = useState<string | null>(null);
  const [status, setStatus] = useState("draft");
  const [templateId, setTemplateId] = useState(STACK_TEMPLATES[0].id);
  const [undo, setUndo] = useState<{ layout: StackWidget[]; theme: StackThemeId; templateId: string } | null>(null);
  const checks = useMemo(
    () => publishChecks({ name: name.trim() || "Untitled Stack", slug: slugDraft || slug || slugify(name || "Untitled Stack"), thesis, why, items, layout }),
    [name, slugDraft, slug, thesis, why, items, layout],
  );
  const ready = checks.filter((c) => c.ok).length;
  const selected = layout.find((w) => w.id === selectedId) ?? null;
  const research = layout.filter((w) => w.t === "research");
  const activeTheme = themeOf(theme, customTheme);

  useEffect(() => {
    if (!previewMode) return;
    try {
      const raw = sessionStorage.getItem(PREVIEW_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as Partial<StackRecord> & { slugDraft?: string };
      if (draft.name != null) setName(draft.name);
      if (draft.thesis != null) setThesis(draft.thesis);
      if (draft.why != null) setWhy(draft.why);
      if (draft.theme) setTheme(draft.theme as StackThemeId);
      if (draft.customTheme !== undefined) setCustomTheme(draft.customTheme);
      if (Array.isArray(draft.layout)) setLayout(draft.layout);
      if (Array.isArray(draft.items)) setItems(draft.items);
      if (draft.coverImg !== undefined) setCoverImg(draft.coverImg);
      if (draft.accent) setAccent(draft.accent);
      if (draft.slugDraft) setSlugDraft(draft.slugDraft);
    } catch {
      /* ignore a bad preview payload */
    }
  }, [previewMode]);

  useEffect(() => {
    if (!userId || previewMode) return;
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
  }, [edit, fork, userId, previewMode]);

  const apply = (stack: StackRecord) => {
    setSlug(stack.slug);
    setSlugDraft(stack.slug);
    setName(stack.name === "Untitled Stack" ? "" : stack.name);
    setThesis(stack.thesis);
    setWhy(stack.why);
    setCategory(stack.category || "us-finance");
    setTag(stack.tag);
    setTheme((stack.theme as StackThemeId) || "raptor");
    setCustomTheme(stack.customTheme);
    setLayout(stack.layout);
    setItems(stack.items);
    setCoverImg(stack.coverImg);
    setAccent(stack.accent || "#FFB800");
    setStatus(stack.status);
  };

  const draftPayload = () => ({
    name: name.trim() || "Untitled Stack",
    thesis,
    why,
    theme,
    customTheme,
    layout,
    items,
    coverImg,
    accent,
    slugDraft: slugDraft || slug || slugify(name || "Untitled Stack"),
  });

  const save = async (publish = false) => {
    if (!authenticated || !userId) {
      login();
      return;
    }
    const payload = {
      userId,
      name: name.trim() || "Untitled Stack",
      thesis,
      why,
      category,
      tag,
      theme,
      customTheme,
      layout,
      items,
      coverImg,
      accent,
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

  const applyTemplate = (id: string) => {
    const next = STACK_TEMPLATES.find((t) => t.id === id);
    if (!next) return;
    setUndo({ layout, theme, templateId });
    setLayout(next.layout);
    setTheme(next.theme);
    setTemplateId(next.id);
    setSelectedId(null);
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
    name: name.trim() || "Untitled Stack",
    thesis,
    why,
    theme,
    customTheme,
    layout,
    items,
    coverImg,
  };

  const openPreview = () => {
    try {
      sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(draftPayload()));
    } catch {
      /* preview still opens with the current canvas */
    }
    window.open("/stacks/studio?preview=1", "_blank", "noopener");
  };

  if (previewMode) {
    return (
      <div className="page-studio rx-studio">
        <div className="ss-stage">
          <div className="ss-frame" data-dev="desktop" style={{ ["--fbg" as string]: activeTheme.bg }}>
            <div className="ss-urlbar">
              <i />
              <i />
              <i />
              <span>raptorx.trade/stacks/{slugDraft || slug || "YourStack"}</span>
            </div>
            <div className="ss-cv">
              <StackTerminal stack={preview} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-studio rx-studio">
      <div className={`ss${panelOpen ? " is-panel" : ""}`}>
        <header className="ss-top">
          <Link className="ss-back" href="/claw-v5?view=mine" aria-label="Back to Claw AI 5.0">
            <StudioIcon name="chevr" size={14} />
            <img src="/images/claw-logo-96.webp" width={20} height={20} alt="" />
            <span>Stack Studio</span>
          </Link>
          <label className="ss-name">
            <StudioIcon name="pen" size={13} />
            <input id="ssName" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Name your Stack" />
          </label>
          <div className="ss-dev rx-seg" role="group" aria-label="Preview size">
            {(["desktop", "tablet", "mobile"] as const).map((d) => (
              <button key={d} type="button" className={`rx-seg__item${device === d ? " is-active" : ""}`} aria-pressed={device === d} onClick={() => setDevice(d)}>
                {d}
              </button>
            ))}
          </div>
          <span className={`ss-saved${saved ? " is-on" : ""}`}>Draft saved</span>
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={() => void save(false)}>
            Save draft
          </button>
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={openPreview}>
            <StudioIcon name="eye" size={14} />
            Preview
          </button>
          <span className={`ss-ready${ready === checks.length ? " is-ok" : ""}`}>{ready === checks.length ? "Ready to publish" : `${ready} of ${checks.length} ready`}</span>
          <button type="button" className="rx-btn rx-btn--primary rx-btn--s" onClick={() => setPubOpen(true)}>
            <StudioIcon name="upload" size={14} />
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
                <StudioIcon name={TAB_ICON[id]} size={16} />
                {TAB_LABEL[id]}
              </button>
            ))}
          </nav>
          <div className="ss-panel" id="ssPanel">
            <div className="ss-sheet">
              <b className="ss-sheet__t">{TAB_LABEL[tab]}</b>
              <button type="button" className="rx-icon-btn rx-icon-btn--s ss-sheet__x" aria-label={`Close ${TAB_LABEL[tab]}`} onClick={() => setPanelOpen(false)}>
                <StudioIcon name="x" size={14} />
              </button>
            </div>
            {tab === "templates" ? (
              <>
                <div className="ss-ph">
                  <h2>Templates</h2>
                  <p>Start from a layout, then drag, resize and restyle anything.</p>
                </div>
                <div className="ss-tpl">
                  {STACK_TEMPLATES.map((t) => {
                    const th = STACK_THEME_TOKENS[t.theme];
                    return (
                      <button key={t.id} type="button" className={`ss-tplc${templateId === t.id ? " is-on" : ""}`} onClick={() => applyTemplate(t.id)}>
                        <span
                          className="ss-mini"
                          style={{
                            ["--mb" as string]: th.bg,
                            ["--mp" as string]: th.panel,
                            ["--ma" as string]: th.accent,
                            ["--mu" as string]: th.up,
                            ["--mr" as string]: `${Math.min(th.radius || 0, 6) / 3}px`,
                          }}
                        >
                          {t.layout.map((w) => (
                            <i key={w.id} style={{ ["--w" as string]: w.w, ["--h" as string]: w.h }} data-t={w.t} />
                          ))}
                        </span>
                        <span className="ss-tplc__t">
                          <b>{t.name}</b>
                          <small>{t.note}</small>
                          <em>{STACK_THEMES[t.theme].name} theme</em>
                        </span>
                      </button>
                    );
                  })}
                </div>
                {undo ? (
                  <button
                    type="button"
                    className="rx-btn rx-btn--ghost rx-btn--s ss-undo"
                    onClick={() => {
                      setLayout(undo.layout);
                      setTheme(undo.theme);
                      setTemplateId(undo.templateId);
                      setUndo(null);
                    }}
                  >
                    Undo template change
                  </button>
                ) : null}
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
                      <span>
                        <WidgetIcon t={selected.t} size={18} />
                        <b>{STACK_WIDGETS.find((w) => w.t === selected.t)?.name}</b>
                      </span>
                      <button type="button" className="rx-btn rx-btn--secondary rx-btn--s ss-new" onClick={() => addWidget(selected.t)}>
                        <StudioIcon name="plus" size={12} />
                        New
                      </button>
                      <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Done" onClick={() => setSelectedId(null)}>
                        <StudioIcon name="check" size={12} />
                      </button>
                    </div>
                    <p className="ss-sel__tip">Drag it to move it. Use the toolbar on the canvas for size and order.</p>
                    {selected.t !== "header" && selected.t !== "chart" && selected.t !== "claw" ? (
                      <label className="ss-f">
                        <span>Title</span>
                        <input
                          value={String(selected.o?.title ?? STACK_WIDGETS.find((w) => w.t === selected.t)?.name ?? "")}
                          maxLength={32}
                          onChange={(e) => setLayout((prev) => prev.map((w) => (w.id === selected.id ? { ...w, o: { ...(w.o || {}), title: e.target.value } } : w)))}
                        />
                      </label>
                    ) : null}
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
                          <li key={k} className="ss-wt" data-palette={k} title={spec.desc}>
                            <button
                              type="button"
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData("text/plain", `palette:${k}`);
                                e.dataTransfer.effectAllowed = "copy";
                              }}
                              onClick={() => addWidget(k)}
                              aria-label={`Add ${spec.name}: ${spec.desc}`}
                            >
                              <span className="ss-wt__i">
                                <WidgetIcon t={k} size={22} />
                              </span>
                              <b>{spec.name}</b>
                              {n ? <em className="rx-num">{n}</em> : null}
                              <span className="ss-wt__add">
                                <StudioIcon name="plus" size={10} />
                                New
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
                <p className="ss-hint">Tap New to add a widget at the end, or drag a tile to the exact spot on the canvas. Add as many charts as you like.</p>
              </>
            ) : null}
            {tab === "theme" ? (
              <>
                <div className="ss-ph">
                  <h2>Theme</h2>
                  <p>Five ready themes, or build and upload your own. RaptorX&apos;s top strip keeps its own colours.</p>
                </div>
                <div className="ss-th">
                  {Object.entries(STACK_THEMES).map(([id, t]) => (
                    <button key={id} type="button" className={`ss-thc${theme === id ? " is-on" : ""}`} onClick={() => setTheme(id as StackThemeId)}>
                      <ThemeSwatch theme={STACK_THEME_TOKENS[id]} />
                      <span>
                        <b>{t.name}</b>
                        <small>{t.note}</small>
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`ss-thc${theme === "custom" ? " is-on" : ""}`}
                    onClick={() => {
                      if (!customTheme) setCustomTheme({ ...STACK_THEME_TOKENS.raptor, name: "My theme" });
                      setTheme("custom");
                    }}
                  >
                    <ThemeSwatch theme={themeOf("custom", customTheme || { ...STACK_THEME_TOKENS.raptor, name: "My theme" })} />
                    <span>
                      <b>{(customTheme as { name?: string } | null)?.name || "My theme"}</b>
                      <small>Your colours, fonts and corners</small>
                    </span>
                  </button>
                </div>
                <div className="ss-up">
                  <label className="rx-btn rx-btn--secondary rx-btn--s">
                    <StudioIcon name="upload" size={13} />
                    Upload theme
                    <input
                      type="file"
                      accept="application/json,.json"
                      hidden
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
                  </label>
                  <button
                    type="button"
                    className="rx-btn rx-btn--ghost rx-btn--s"
                    onClick={() => {
                      const t = theme === "custom" && customTheme ? customTheme : STACK_THEME_TOKENS[theme === "custom" ? "raptor" : theme] || STACK_THEME_TOKENS.raptor;
                      const blob = new Blob([JSON.stringify(t, null, 2)], { type: "application/json" });
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(blob);
                      a.download = `${((t as { name?: string }).name || "theme").replace(/\W+/g, "-").toLowerCase()}.json`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                    }}
                  >
                    <StudioIcon name="share" size={13} />
                    Download theme file
                  </button>
                </div>
                <details className="ss-fmt">
                  <summary>
                    <StudioIcon name="info" size={13} />
                    What can I upload?
                  </summary>
                  <p>
                    A theme is a small <b>.json</b> file (up to 20 KB) that sets your terminal&apos;s look:
                  </p>
                  <ul>
                    <li>
                      <b>Colours</b>: bg, panel, line, text, mute, accent, ink, up, down
                    </li>
                    <li>
                      <b>Fonts</b>: font and head, each one of ui, display, serif, mono
                    </li>
                    <li>
                      <b>Corners</b>: radius, 0 to 28 (px)
                    </li>
                    <li>
                      <b>Density</b>: comfy or dense
                    </li>
                  </ul>
                  <pre>{`{ "name": "My desk", "bg": "#0B0A09", "panel": "#151311", "text": "#F5EFE6", "accent": "#FFB800", "up": "#45E3A3", "down": "#FF5C5C", "font": "ui", "head": "display", "radius": 12, "density": "comfy" }`}</pre>
                </details>
                {theme === "custom" ? (
                  <section className="ss-ct">
                    <h3>Customise</h3>
                    <div className="ss-cols">
                      {(
                        [
                          ["bg", "Background"],
                          ["panel", "Panels"],
                          ["text", "Text"],
                          ["mute", "Muted text"],
                          ["accent", "Accent"],
                          ["up", "Up / buy"],
                          ["down", "Down / sell"],
                        ] as const
                      ).map(([k, label]) => (
                        <label key={k} className="ss-col">
                          <input
                            type="color"
                            value={/^#[0-9a-f]{6}$/i.test(String((customTheme as Record<string, string> | null)?.[k] || "")) ? String((customTheme as Record<string, string>)[k]) : "#222222"}
                            onChange={(e) => setCustomTheme({ ...(typeof customTheme === "object" && customTheme ? customTheme : STACK_THEME_TOKENS.raptor), [k]: e.target.value, name: "My theme" })}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                ) : null}
                <section className="ss-ct">
                  <h3>Brand</h3>
                  <div className="ss-cols">
                    <label className="ss-col">
                      <input type="color" value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : "#FFB800"} onChange={(e) => setAccent(e.target.value)} />
                      <span>Stack colour</span>
                    </label>
                  </div>
                  <label className="ss-ban">
                    {coverImg ? <img src={coverImg} alt="" /> : <StudioIcon name="upload" size={16} />}
                    <span>
                      <b>{coverImg ? "Change header image" : "Upload a header image"}</b>
                      <small>Shows behind the Stack header widget · 1600 × 400</small>
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => setCoverImg(String(reader.result || ""));
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  {coverImg ? (
                    <button type="button" className="rx-btn rx-btn--ghost rx-btn--s" onClick={() => setCoverImg(null)}>
                      Remove image
                    </button>
                  ) : null}
                </section>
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
                    <span>raptorx.trade/stacks/</span>
                    <input data-f="slug" value={slugDraft} maxLength={48} spellCheck={false} placeholder="YourStack" onChange={(e) => setSlugDraft(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
                  </span>
                  <small>Letters and numbers only. This is the link you share.</small>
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
                  {items.length ? (
                    items.map((item, i) => (
                      <div key={`${item.kind}-${i}`} className="ss-it">
                        <span className="ss-it__n">
                          <b>{item.kind === "t" ? item.symbol : item.question}</b>
                        </span>
                        <button type="button" className="rx-icon-btn rx-icon-btn--s" aria-label="Remove" onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}>
                          ×
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="ss-hint">Nothing added yet. Add a token or a market question below.</p>
                  )}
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
                          <WidgetIcon t="research" size={20} />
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
                  <StudioIcon name="plus" size={13} />
                  {research.length ? "Add another Research widget" : "Add a Research widget to the canvas"}
                </button>
                <p className="ss-hint">Tip: click a title or paragraph in the widget to type. Use Draft with Claw inside the widget for a first version.</p>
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
            if (id.startsWith("palette:")) {
              addWidget(id.slice(8) as StackWidgetType);
              return;
            }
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
          <div className="ss-frame" data-dev={device} style={{ ["--fbg" as string]: activeTheme.bg }}>
            <div className="ss-urlbar">
              <i />
              <i />
              <i />
              <span>raptorx.trade/stacks/{slugDraft || slug || slugify(name || "YourStack")}</span>
            </div>
            <div className="ss-cv">
              <div className="ss-cols12" aria-hidden="true">
                {Array.from({ length: 12 }, (_, i) => (
                  <i key={i} />
                ))}
              </div>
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
      </div>
      {pubOpen ? (
        <div className="ss-modal">
          <div className="ss-modal__scrim" onClick={() => setPubOpen(false)} />
          <div className="ss-modal__box rx-raised" role="dialog" aria-modal="true" aria-labelledby="pubTitle">
            <h2 id="pubTitle">{status === "published" ? "Publish changes" : "Publish your Stack"}</h2>
            <div className="ss-pubu">
              <span>Your terminal goes live at</span>
              <b>/stacks/{slugDraft || slug || slugify(name || "Untitled Stack")}</b>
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
