"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import type { StackItem, StackWidget } from "@/lib/stacks/catalog";
import { STACK_WIDGETS } from "@/lib/stacks/catalog";
import { tradeHref, uniqueStackItems } from "@/lib/stacks/items";
import type { StackRecord } from "@/lib/stacks/server";
import { themeOf, themeStyle } from "@/lib/stacks/theme";
import { AllocationWidget, ChartWidget, MoversWidget, PerformanceWidget, PositionsWidget } from "@/components/stacks/StackLiveWidgets";

const WIDTHS = [3, 4, 6, 8, 12];

export function StackTerminal({
  stack,
  edit,
  device,
  onAskClaw,
  selectedId,
  onSelect,
  onLayout,
  onEditWhy,
}: {
  stack: Pick<StackRecord, "name" | "thesis" | "why" | "theme" | "customTheme" | "layout" | "items" | "coverImg"> & {
    ownerName?: string;
  };
  edit?: boolean;
  device?: "desktop" | "tablet" | "mobile";
  onAskClaw?: (q: string) => void;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onLayout?: (layout: StackWidget[]) => void;
  onEditWhy?: () => void;
}) {
  const theme = themeOf(stack.theme, stack.customTheme);
  const layout = stack.layout?.length ? stack.layout : [{ id: "header-1", t: "header" as const, w: 12, h: 2 }];
  const patch = (id: string, next: Partial<StackWidget>) => {
    onLayout?.(layout.map((w) => (w.id === id ? { ...w, ...next } : w)));
  };
  const move = (id: string, dir: number) => {
    const i = layout.findIndex((w) => w.id === id);
    const j = Math.max(0, Math.min(layout.length - 1, i + dir));
    if (i < 0 || i === j) return;
    const next = [...layout];
    const [w] = next.splice(i, 1);
    next.splice(j, 0, w);
    onLayout?.(next);
  };
  return (
    <div
      className={`tm${theme.glass ? " tm--glass" : ""}${theme.density === "dense" ? " tm--dense" : ""}${edit ? " tm--edit" : ""}${device && device !== "desktop" ? ` tm--${device}` : ""}`}
      style={themeStyle(theme) as CSSProperties}
    >
      {stack.why ? (
        <button type="button" className="tm-why" onClick={() => edit && onEditWhy?.()}>
          <span className="tm-why__by">
            <span>
              <small>Why I built this</small>
              <b>@{stack.ownerName || "Creator"}</b>
            </span>
          </span>
          <p>{stack.why}</p>
        </button>
      ) : edit ? (
        <button type="button" className="tm-why tm-why--empty" onClick={() => onEditWhy?.()}>
          <span>
            <b>Why did you build this Stack?</b>
            <small>Write one paragraph about your thinking. It opens your Stack, so visitors get the context before the markets.</small>
          </span>
        </button>
      ) : null}
      <div className="tm-grid">
        {layout.map((w) => (
          <Widget
            key={w.id}
            widget={w}
            stack={stack}
            edit={edit}
            selected={selectedId === w.id}
            onAskClaw={onAskClaw}
            onSelect={() => onSelect?.(w.id)}
            onPatch={(next) => patch(w.id, next)}
            onMove={(dir) => move(w.id, dir)}
            onRemove={() => onLayout?.(layout.filter((x) => x.id !== w.id))}
            onDropOn={() => {
              /* handled by parent drag */
            }}
          />
        ))}
      </div>
    </div>
  );
}

function Widget({
  widget,
  stack,
  edit,
  selected,
  onAskClaw,
  onSelect,
  onPatch,
  onMove,
  onRemove,
}: {
  widget: StackWidget;
  stack: Pick<StackRecord, "name" | "thesis" | "why" | "items" | "coverImg">;
  edit?: boolean;
  selected?: boolean;
  onAskClaw?: (q: string) => void;
  onSelect?: () => void;
  onPatch?: (next: Partial<StackWidget>) => void;
  onMove?: (dir: number) => void;
  onRemove?: () => void;
  onDropOn?: () => void;
}) {
  const spec = STACK_WIDGETS.find((w) => w.t === widget.t);
  const title = String(widget.o?.title ?? (widget.t === "chart" || widget.t === "header" || widget.t === "claw" || widget.t === "text" || widget.t === "image" ? "" : spec?.name ?? widget.t));
  const items = uniqueStackItems(stack.items);
  const markets = items.filter((i): i is Extract<StackItem, { kind: "m" }> => i.kind === "m");
  const tokens = items.filter((i): i is Extract<StackItem, { kind: "t" }> => i.kind === "t");
  const note = String(widget.o?.note || "");
  return (
    <section
      className={`tm-w tm-w--${widget.t}${selected ? " is-sel" : ""}`}
      style={{ ["--w" as string]: widget.w, ["--h" as string]: widget.h }}
      data-wid={widget.id}
      tabIndex={edit ? 0 : undefined}
      onClick={() => edit && onSelect?.()}
      draggable={!!edit}
      onDragStart={(e) => {
        if (!edit) return;
        e.dataTransfer.setData("text/plain", widget.id);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      {edit && selected ? (
        <div className="tm-tools">
          <b>{title}</b>
          <button type="button" onClick={() => onMove?.(-1)} aria-label="Move left">
            ←
          </button>
          <button type="button" onClick={() => onMove?.(1)} aria-label="Move right">
            →
          </button>
          <span className="tm-tools__sz">
            {WIDTHS.map((n) => (
              <button key={n} type="button" className={widget.w === n ? "is-on" : ""} onClick={() => onPatch?.({ w: n })}>
                {n === 12 ? "Full" : n}
              </button>
            ))}
          </span>
          <button type="button" onClick={() => onPatch?.({ h: Math.max(1, widget.h - 1) })} aria-label="Shorter">
            −
          </button>
          <button type="button" onClick={() => onPatch?.({ h: Math.min(10, widget.h + 1) })} aria-label="Taller">
            +
          </button>
          <button type="button" onClick={() => onRemove?.()}>
            Remove
          </button>
        </div>
      ) : null}
      {title ? (
        <div className="tm-w__h">
          <h2>{title}</h2>
          {widget.t === "markets" || widget.t === "watchlist" ? (
            <span className="tm-live">
              <i />
              Live
            </span>
          ) : widget.t === "ticket" ? (
            <span className="tm-meta">1-click</span>
          ) : widget.t === "positions" ? (
            <span className="tm-meta">{items.length} positions</span>
          ) : widget.t === "movers" ? (
            <span className="tm-meta">24h</span>
          ) : null}
        </div>
      ) : null}
      <div className="tm-w__b">
        {edit && widget.t !== "header" ? (
          note ? (
            <div className="tm-note">
              <p>{note}</p>
            </div>
          ) : (
            <button
              type="button"
              className="tm-ed tm-note tm-note--add"
              onClick={(e) => {
                e.stopPropagation();
                const next = window.prompt("Tell readers why this is here", "");
                if (next == null) return;
                onPatch?.({ o: { ...(widget.o || {}), note: next } });
              }}
            >
              Add a note for readers
            </button>
          )
        ) : note ? (
          <div className="tm-note">
            <p>{note}</p>
          </div>
        ) : null}
        {widget.t === "header" ? (
          <div className="tm-hero">
            {stack.coverImg ? <img className="tm-hero__img" src={stack.coverImg} alt="" /> : null}
            <div className="tm-hero__in">
              <div className="tm-hero__t">
                <h1>{stack.name || "Untitled Stack"}</h1>
                <p>{stack.thesis}</p>
              </div>
            </div>
          </div>
        ) : null}
        {widget.t === "watchlist" ? (
          tokens.length ? (
            <ul className="tm-list">
              {tokens.map((t) => (
                <li key={t.symbol}>
                  <span className="tm-list__n">
                    <b>{t.symbol}</b>
                  </span>
                  <span className="tm-bs">
                    <Link className="tm-buy" href={tradeHref(t)}>
                      Buy
                    </Link>
                    <Link className="tm-sell" href={tradeHref(t)}>
                      Sell
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="tm-empty">Add a coin or stock to fill the watchlist.</p>
          )
        ) : null}
        {widget.t === "markets" ? (
          markets.length ? (
            <ul className="tm-list">
              {markets.map((m) => (
                <li key={m.question}>
                  <span className="tm-list__n">
                    {m.href ? <Link href={m.href}>{m.question}</Link> : <b>{m.question}</b>}
                  </span>
                  {m.href ? (
                    <span className="tm-yn">
                      <Link className="tm-yes" href={m.href}>
                        Yes {m.yesCents != null ? `${m.yesCents}¢` : ""}
                      </Link>
                      <Link className="tm-no" href={m.href}>
                        No
                      </Link>
                    </span>
                  ) : m.yesCents != null ? (
                    <span className="tm-yes">Yes {m.yesCents}¢</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="tm-empty">Search trending markets or type your own question.</p>
          )
        ) : null}
        {widget.t === "ticket" ? (
          <div>
            {tokens[0] ? (
              <Link className="tm-btn" href={tradeHref(tokens[0])}>
                Trade {tokens[0].symbol}
              </Link>
            ) : markets[0]?.href ? (
              <Link className="tm-btn" href={markets[0].href}>
                Trade {markets[0].question}
              </Link>
            ) : (
              <p className="tm-empty">Nothing to trade yet.</p>
            )}
          </div>
        ) : null}
        {widget.t === "research" || widget.t === "text" ? <p>{String(widget.o?.text || stack.why || stack.thesis || "No research note yet.")}</p> : null}
        {widget.t === "claw" ? (
          <button type="button" className="tm-btn" onClick={() => onAskClaw?.(`What should I know about ${stack.name}? ${stack.thesis}`)}>
            Ask Claw
          </button>
        ) : null}
        {widget.t === "news" ? <p className="tm-empty">Headlines tied to this Stack show here from the Newsroom.</p> : null}
        {widget.t === "chart" ? <ChartWidget items={items} /> : null}
        {widget.t === "positions" ? <PositionsWidget items={items} /> : null}
        {widget.t === "movers" ? <MoversWidget items={items} /> : null}
        {widget.t === "performance" ? <PerformanceWidget items={items} /> : null}
        {widget.t === "allocation" ? <AllocationWidget items={items} /> : null}
        {widget.t === "image" ? (stack.coverImg ? <img src={stack.coverImg} alt="" /> : <p className="tm-empty">No image yet.</p>) : null}
      </div>
    </section>
  );
}
