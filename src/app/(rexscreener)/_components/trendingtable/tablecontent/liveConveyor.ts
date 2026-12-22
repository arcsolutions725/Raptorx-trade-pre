/**
 * The list flowing from its top to its bottom, slightly fast (owner: "from top to bottom, not bottom to
 * top": #1 first, then #2, #3 … #25 and #1 again). Like scrolling down the list: the rows slide UP and the
 * next coins come in at the bottom. One transform animation per row, so the compositor moves them: no
 * JavaScript, style, layout or paint per frame, and no copied rows.
 *
 * With total height L and the tallest row r, an item at `y` travels from L - r up to -r and starts over.
 * The window is L - r tall and clips, so the jump back to the bottom happens just outside it: 24 of 25 rows
 * show, the 25th is on its way in. The page's scrollTop is never touched.
 *
 * All animations hang on one clock (`zero` while running, `elapsed` while paused), so an item can get a new
 * animation at any moment (rows changing places) and still line up with the others to the pixel.
 */

/** Flow speed (px / s). "Slightly fast": a 25-row page takes ~50 s to go round. */
export const LIST_FLOW_SPEED = 34;

type Built = {
  items: HTMLElement[];
  ys: Map<HTMLElement, number>;
  /** Item heights (px), for `cull`. */
  hs: Map<HTMLElement, number>;
  anims: Map<HTMLElement, Animation>;
  /** Full cycle (px), tallest row (px), cycle (ms). */
  L: number;
  r: number;
  T: number;
};

const itemsOf = (track: HTMLElement) =>
  Array.from(track.children).filter((el) => el.classList.contains("rx-flow__item")) as HTMLElement[];

/** Heights to the fraction of a pixel (phones have rows like 58.5 px; offsetTop is rounded). */
function measure(items: HTMLElement[]) {
  const heights = items.map((el) => el.getBoundingClientRect().height);
  const ys = new Map<HTMLElement, number>();
  const hs = new Map<HTMLElement, number>();
  let y = 0;
  items.forEach((el, i) => {
    ys.set(el, y);
    hs.set(el, heights[i]);
    y += heights[i];
  });
  return { ys, hs, L: y, r: Math.ceil(Math.max(0, ...heights)) };
}

/**
 * A grid (the prediction cards): places from the layout (a row of cards shares one), the cycle is the grid's
 * height plus one gap, and the tallest row with its gap is what hides at the end.
 */
function measureGrid(items: HTMLElement[], track: HTMLElement) {
  const gap = parseFloat(getComputedStyle(track).rowGap) || 0;
  const ys = new Map<HTMLElement, number>();
  const hs = new Map<HTMLElement, number>();
  let bottom = 0;
  let tallest = 0;
  for (const el of items) {
    ys.set(el, el.offsetTop);
    hs.set(el, el.offsetHeight);
    bottom = Math.max(bottom, el.offsetTop + el.offsetHeight);
    tallest = Math.max(tallest, el.offsetHeight);
  }
  return { ys, hs, L: bottom + gap, r: Math.ceil(tallest + gap) };
}

const clock = () => Number(document.timeline?.currentTime ?? performance.now());

/** `cull`: how often the items near the view are looked up (ms). The flow moves ~9 px in that time. */
const CULL_TICK_MS = 250;

export class Conveyor {
  private built: Built | null = null;
  private running = false;
  private zero = 0;
  private elapsed = 0;
  private cullTimer: ReturnType<typeof setInterval> | null = null;
  /** `cull`: where a still item was put (px from the top of the window). */
  private stillAt = new Map<HTMLElement, number>();

  constructor(
    private readonly win: HTMLElement,
    private readonly track: HTMLElement,
    /** The items are a grid of cards, several to a row. */
    private readonly grid = false,
    /**
     * The scroll area, to animate only the items in or near its view; the rest stand still at their place
     * (off screen), with no animation. Every animated item is a GPU layer: 125 prediction cards at 3x pixels
     * are ~460 MB, and iOS kills the tab ("Can't open this page", 2026-12-22). The flow holds while the view
     * scrolls, so the view itself never moves under it.
     */
    private readonly cullView?: () => HTMLElement | null,
  ) {}

  private measure(items: HTMLElement[]) {
    return this.grid ? measureGrid(items, this.track) : measure(items);
  }

  get on(): boolean {
    return this.built != null;
  }

  /** Distance travelled (px, 0…L). */
  offset(): number {
    const b = this.built;
    if (!b) return 0;
    const t = this.running ? clock() - this.zero : this.elapsed;
    const o = ((t / b.T) * b.L) % b.L;
    return o < 0 ? o + b.L : o;
  }

  /** Where an item whose place in the list is at `y` shows now, from the top of the window (px). */
  place(y: number, offset = this.offset()): number {
    const b = this.built;
    return b ? ((((y - offset + b.r) % b.L) + b.L) % b.L) - b.r : y;
  }

  /** Further apart than this (a move is a few places), the two places are on both ends of the window. */
  get wrapGap(): number {
    return this.built ? this.built.L / 2 : Infinity;
  }

  /** Builds it from the items now in the track (false: too few of them). Starts paused. */
  build(offset = this.offset()): boolean {
    this.drop();
    const items = itemsOf(this.track);
    if (items.length < 3 || typeof items[0].animate !== "function") return false;
    // reads first, then writes: one layout
    const { ys, hs, L, r } = this.measure(items);
    if (L <= r * 2) return false;
    const T = (L / LIST_FLOW_SPEED) * 1000;
    this.built = { items, ys, hs, anims: new Map(), L, r, T };
    this.running = false;
    this.elapsed = (offset / L) * T;
    this.win.style.height = `${L - r}px`;
    this.win.classList.add("is-on");
    if (this.cullView) {
      this.cull();
      this.cullTimer = setInterval(() => this.cull(), CULL_TICK_MS);
    } else {
      for (const el of items) this.animate(el);
    }
    return true;
  }

  /** The window's part that shows in the scroll area (px from the top of the window), with a margin. */
  private nearView(): { top: number; bottom: number } {
    const sc = this.cullView?.();
    const s = sc?.getBoundingClientRect();
    const winTop = this.win.getBoundingClientRect().top;
    const top = Math.max(s ? s.top : 0, 0) - winTop;
    const bottom = Math.min(s ? s.bottom : window.innerHeight, window.innerHeight) - winTop;
    const margin = Math.max(300, (bottom - top) / 2);
    return { top: top - margin, bottom: bottom + margin };
  }

  /** `cull`: items near the view flow, the others stand still where they are now (off screen). */
  private cull() {
    const b = this.built;
    if (!b) return;
    const { top, bottom } = this.nearView();
    const offset = this.offset();
    const near = (p: number, el: HTMLElement) => p + (b.hs.get(el) ?? b.r) > top && p < bottom;
    for (const el of b.items) {
      const y = b.ys.get(el) ?? 0;
      const p = this.place(y, offset);
      if (near(p, el)) {
        if (!b.anims.has(el)) {
          this.stillAt.delete(el);
          this.animate(el);
        }
        continue;
      }
      const still = this.stillAt.get(el);
      if (b.anims.has(el) || still == null || near(still, el)) {
        b.anims.get(el)?.cancel();
        b.anims.delete(el);
        el.style.transform = `translateY(${p - y}px)`;
        this.stillAt.set(el, p);
      }
    }
  }

  /** After a render: rows that changed places get their new path, anything else rebuilds. */
  sync() {
    const b = this.built;
    if (!b) return;
    const items = itemsOf(this.track);
    const now = this.measure(items);
    const same =
      items.length === b.items.length &&
      items.every((el) => b.ys.has(el)) &&
      Math.abs(now.L - b.L) < 0.5;
    if (!same) {
      const was = this.running;
      this.build();
      if (was) this.play();
      return;
    }
    const moved = items.filter(
      (el) => Math.abs((now.ys.get(el) ?? 0) - (b.ys.get(el) ?? 0)) > 0.01,
    );
    b.items = items;
    for (const el of items) b.hs.set(el, now.hs.get(el) ?? b.r);
    for (const el of moved) b.ys.set(el, now.ys.get(el) ?? 0);
    if (!this.cullView) {
      for (const el of moved) this.animate(el);
      return;
    }
    for (const el of moved) {
      if (b.anims.has(el)) this.animate(el);
      else this.stillAt.delete(el);
    }
    this.cull();
  }

  play() {
    const b = this.built;
    if (!b || this.running) return;
    this.zero = clock() - this.elapsed;
    this.running = true;
    for (const [el, a] of b.anims) a.startTime = this.zero - this.phase(b, el);
  }

  pause() {
    const b = this.built;
    if (!b || !this.running) return;
    this.elapsed = clock() - this.zero;
    this.running = false;
    for (const [el, a] of b.anims) {
      a.pause();
      a.currentTime = this.elapsed + this.phase(b, el);
    }
  }

  /**
   * Every row back in its own place for the trader scrolling the list by hand (#1 at the top, so they can
   * scroll up to rows that already went by), without the view jumping: the row at the top of the view
   * stays where it is on screen and the scroll area (`scroller`, or the page) scrolls to it.
   */
  release(scroller: HTMLElement | null) {
    const b = this.built;
    if (!b) return;
    // the first row showing: below the top of the scroll area and of the window (the row on its way round
    // sits just above the window, clipped)
    const viewTop = Math.max(scroller ? scroller.getBoundingClientRect().top : 0, this.win.getBoundingClientRect().top);
    let anchor: HTMLElement | null = null;
    let anchorTop = 0;
    for (const el of b.items) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= viewTop + 1) continue; // above the view
      if (!anchor || r.top < anchorTop) {
        anchor = el;
        anchorTop = r.top;
      }
    }
    this.drop();
    if (!anchor) return;
    const delta = anchor.getBoundingClientRect().top - anchorTop;
    if (Math.abs(delta) < 0.5) return;
    if (scroller) scroller.scrollTop += delta;
    else window.scrollBy(0, delta);
  }

  /** Every row back in its own place. */
  drop() {
    const b = this.built;
    if (!b) return;
    if (this.running) this.elapsed = clock() - this.zero;
    this.running = false;
    this.built = null;
    for (const a of b.anims.values()) a.cancel();
    if (this.cullTimer) clearInterval(this.cullTimer);
    this.cullTimer = null;
    for (const el of this.stillAt.keys()) el.style.transform = "";
    this.stillAt.clear();
    this.win.style.height = "";
    this.win.classList.remove("is-on");
  }

  /** How far into its cycle an item is when the list hasn't moved (one cycle ahead: never below 0). */
  private phase(b: Built, el: HTMLElement): number {
    return ((b.L - b.r - (b.ys.get(el) ?? 0)) / b.L + 1) * b.T;
  }

  private animate(el: HTMLElement) {
    const b = this.built;
    if (!b) return;
    const y = b.ys.get(el) ?? 0;
    b.anims.get(el)?.cancel();
    const a = el.animate(
      [
        { transform: `translateY(${b.L - b.r - y}px)` },
        { transform: `translateY(${-b.r - y}px)` },
      ],
      { duration: b.T, iterations: Infinity },
    );
    b.anims.set(el, a);
    if (this.running) {
      a.startTime = this.zero - this.phase(b, el);
    } else {
      a.pause();
      a.currentTime = this.elapsed + this.phase(b, el);
    }
  }
}
