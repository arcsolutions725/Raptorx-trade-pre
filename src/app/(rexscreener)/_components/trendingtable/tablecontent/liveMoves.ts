/**
 * The order rules of the RexScreener's live list (owner request): a coin whose price went up moves above
 * the coin over it, a coin whose price went down moves below the coin under it; the bigger the change, the
 * more places. No coin ever moves against its own price. Pure functions, used by LiveRows.tsx.
 */

/** 1 = the price went up (the row climbs), -1 = it went down (the row drops). */
export type MoveDir = 1 | -1;
/** `places` = how far it wants to go; `size` = how big the price change was (relative). */
export type Shift = { dir: MoveDir; places: number; size: number };
export type Move = Shift & { key: string };

/** A price has moved from one cent on… */
const MOVE_USD = 0.01;
/** …or, where a cent would be a big step (coins under $1,000), from 0.001% on. */
const MOVE_REL = 0.00001;

/** One more place for every 0.01% of price change, up to this many. */
const PLACE_REL = 0.0001;
export const MAX_PLACES = 5;

/** Which way a price moved (0: less than a cent, and less than 0.001%). */
export function priceMove(before: number, now: number): MoveDir | 0 {
  const d = now - before;
  if (!Number.isFinite(d) || d === 0) return 0;
  // a hair of tolerance: 70.58 - 70.57 is 0.00999… in floating point
  if (Math.abs(d) < Math.min(MOVE_USD, Math.abs(before) * MOVE_REL) * 0.999999) return 0;
  return d > 0 ? 1 : -1;
}

/** The same with its size: how many places the coin moves for it (null: not a move). */
export function priceShift(before: number, now: number): Shift | null {
  const dir = priceMove(before, now);
  if (!dir) return null;
  const size = before > 0 ? Math.abs(now / before - 1) : 0;
  return { dir, size, places: Math.min(MAX_PLACES, 1 + Math.floor(size / PLACE_REL + 1e-6)) };
}

/** Up to this many moves per price refresh, the biggest price changes first (the rest wait for the next). */
export const MAX_MOVES = 10;

/**
 * The moves of one refresh in playing order: the coins in view first (that is where the trader looks), each
 * group with its biggest price change first.
 */
export function planMoves(
  order: string[],
  shifts: Map<string, Shift>,
  inView: (key: string) => boolean = () => true,
): Move[] {
  return order
    .flatMap((key) => {
      const s = shifts.get(key);
      return s ? [{ ...s, key, seen: inView(key) }] : [];
    })
    .sort((a, b) => Number(b.seen) - Number(a.seen) || b.size - a.size)
    .slice(0, MAX_MOVES)
    .map(({ key, dir, places, size }) => ({ key, dir, places, size }));
}

/**
 * `order` with one move made, as far as it can go (the same array when it can't): a riser doesn't pass
 * another coin that is up (that would push it down), a faller doesn't pass one that is down, the ends of the
 * list stay, and nothing passes a `pinned` row (the ones at the mouse). `dirs` = which way each coin went, as
 * its price's green / red shows it.
 */
export function applyMove(
  order: string[],
  move: Move,
  dirs: Map<string, MoveDir>,
  pinned?: Set<string>,
): string[] {
  const i = order.indexOf(move.key);
  if (i < 0 || pinned?.has(move.key)) return order;
  let j = i;
  for (let n = 0; n < move.places; n++) {
    const other = order[j - move.dir];
    if (other === undefined || dirs.get(other) === move.dir || pinned?.has(other)) break;
    j -= move.dir;
  }
  if (j === i) return order;
  const next = [...order];
  next.splice(i, 1);
  next.splice(j, 0, move.key);
  return next;
}

/**
 * The same for cards in `cols` columns: a riser changes places with the card above it, a faller with the one
 * below (two rows for a big change), by the same rules.
 */
export function applyGridMove(
  order: string[],
  move: Move,
  dirs: Map<string, MoveDir>,
  cols: number,
  pinned?: Set<string>,
): string[] {
  let i = order.indexOf(move.key);
  if (i < 0 || pinned?.has(move.key)) return order;
  let next = order;
  for (let n = 0; n < (move.places >= MAX_PLACES ? 2 : 1); n++) {
    const j = i - move.dir * cols;
    const other = order[j];
    if (j < 0 || other === undefined || dirs.get(other) === move.dir || pinned?.has(other)) break;
    if (next === order) next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    i = j;
  }
  return next;
}

/**
 * Plays the first move of `queue` that has somewhere to go and takes it out; the ones that don't (yet) stay,
 * a move before them may make room. null: none left that can be played.
 */
export function playNext(
  queue: Move[],
  order: string[],
  dirs: Map<string, MoveDir>,
  pinned?: Set<string>,
  apply: typeof applyMove = applyMove,
): { order: string[]; move: Move } | null {
  for (let q = 0; q < queue.length; q++) {
    const next = apply(order, queue[q], dirs, pinned);
    if (next === order) continue;
    const [move] = queue.splice(q, 1);
    return { order: next, move };
  }
  return null;
}

/** The live order after a refetch of the list: known rows keep their place, new ones come in where the
 *  list has them, gone ones leave. */
export function reconcileOrder(live: string[], base: string[]): string[] {
  const inBase = new Set(base);
  const kept = live.filter((k) => inBase.has(k));
  if (kept.length === base.length) return kept;
  const have = new Set(kept);
  const next = [...kept];
  base.forEach((k, i) => {
    if (!have.has(k)) next.splice(Math.min(i, next.length), 0, k);
  });
  return next;
}
