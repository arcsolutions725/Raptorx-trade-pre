/**
 * The order rules of the RexScreener's live list (owner request): a coin whose price went up moves above
 * the coin over it, a coin whose price went down moves below the coin under it. Pure functions, used by
 * LiveRows.tsx.
 */

/** 1 = the price went up (the row climbs), -1 = it went down (the row drops). */
export type MoveDir = 1 | -1;
export type Move = { key: string; dir: MoveDir };

/** A price has moved from one cent on… */
const MOVE_USD = 0.01;
/** …or, where a cent would be a big step (coins under $100), from 0.01% on. */
const MOVE_REL = 0.0001;

/** Which way a price moved (0: not by a cent, or 0.01% for coins where a cent is a lot). */
export function priceMove(before: number, now: number): MoveDir | 0 {
  const d = now - before;
  if (!Number.isFinite(d) || d === 0) return 0;
  // a hair of tolerance: 70.58 - 70.57 is 0.00999… in floating point
  if (Math.abs(d) < Math.min(MOVE_USD, Math.abs(before) * MOVE_REL) * 0.999999) return 0;
  return d > 0 ? 1 : -1;
}

/**
 * The single-place moves of one refresh, in the order they are played. Every riser climbs one place and
 * every faller drops one place, except where that would break the rule for its neighbour: a riser does
 * not pass another riser (both go up), a faller does not pass another faller, the ends of the list stay.
 */
export function planMoves(order: string[], dirs: Map<string, MoveDir>): Move[] {
  const list = [...order];
  const moves: Move[] = [];
  /** Already pushed one place down by a riser in this refresh. */
  const dropped = new Set<string>();
  for (let i = 1; i < list.length; i++) {
    const key = list[i];
    const above = list[i - 1];
    if (dirs.get(key) !== 1 || dirs.get(above) === 1) continue;
    list[i - 1] = key;
    list[i] = above;
    if (dirs.get(above) === -1) dropped.add(above);
    moves.push({ key, dir: 1 });
  }
  for (let i = list.length - 2; i >= 0; i--) {
    const key = list[i];
    const below = list[i + 1];
    if (dirs.get(key) !== -1 || dropped.has(key)) continue;
    if (dirs.get(below) === -1 || dirs.get(below) === 1) continue;
    list[i + 1] = key;
    list[i] = below;
    moves.push({ key, dir: -1 });
  }
  return moves;
}

/** `order` with one move made (the same array when there is nowhere to go). */
export function applyMove(order: string[], move: Move): string[] {
  const i = order.indexOf(move.key);
  const j = i - move.dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  next[i] = order[j];
  next[j] = order[i];
  return next;
}

/**
 * The next move that can be played on `order` without pushing a coin against its own price (the moves are
 * not played in the order they were planned in), taken out of `queue`; null when none is left.
 */
export function takePlayable(
  queue: Move[],
  order: string[],
  dirs: Map<string, MoveDir>,
): Move | null {
  for (let q = 0; q < queue.length; q++) {
    const m = queue[q];
    const other = order[order.indexOf(m.key) - m.dir];
    // a riser never pushes another riser down, a faller never lifts another faller
    if (other === undefined || dirs.get(other) === m.dir) continue;
    queue.splice(q, 1);
    return m;
  }
  queue.length = 0;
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

/**
 * The moves in playing order, one at a time: the ones in view evenly between the others, so something keeps
 * moving where the trader looks.
 */
export function spreadMoves(moves: Move[], inView: (key: string) => boolean): Move[] {
  const seen = moves.filter((m) => inView(m.key));
  const rest = moves.filter((m) => !inView(m.key));
  if (!seen.length || !rest.length) return moves;
  const out: { at: number; move: Move }[] = [
    ...seen.map((move, i) => ({ at: i / seen.length, move })),
    ...rest.map((move, i) => ({ at: (i + 0.5) / rest.length, move })),
  ];
  return out.sort((a, b) => a.at - b.at).map((o) => o.move);
}
