import { BAR, CHECKERS, allHome, clonePosition, mirror } from './position.ts';
import type { Player, Position, Step } from './position.ts';

/** Is moving one checker from `from` by `die` pips legal on this board, ignoring dice obligations? */
export function canStep(pos: Position, p: Player, from: number, die: number): boolean {
  const a = pos.n[p];
  if (!a[from] || from === 0) return false;
  if (a[BAR] && from !== BAR) return false;
  if ((pos.pin[p] >> from) & 1) return false;
  const to = from - die;
  if (to >= 1) {
    const m = mirror(pos.v, to);
    const o = pos.n[1 - p][m];
    if (o === 0) return true;
    if (pos.v === 'gulbara') return false; // one checker owns the point
    if (o >= 2) return false;
    // Тапа: a lone enemy checker that traps one of ours is a block, not a blot.
    return !((pos.pin[p] >> to) & 1);
  }
  if (!allHome(pos, p)) return false;
  if (to === 0) return true;
  // A larger die bears off only from the highest occupied point (a trapped checker still occupies it).
  for (let i = from + 1; i <= 6; i++) if (a[i]) return false;
  return true;
}

/** Mutates `pos`. The caller must have checked `canStep`. */
export function applyStep(pos: Position, p: Player, from: number, die: number): Step {
  const a = pos.n[p];
  const o = pos.n[1 - p];
  const to = Math.max(0, from - die);
  const st: Step = { from, die, to };
  a[from]--;
  if (pos.v === 'tapa' && a[from] === 0) {
    const m = mirror('tapa', from);
    pos.pin[1 - p] &= ~(1 << m); // the last captor left: release
  }
  a[to]++;
  if (to > 0 && pos.v !== 'gulbara') {
    const m = mirror(pos.v, to);
    if (o[m] === 1) {
      if (pos.v === 'standard') { o[m] = 0; o[BAR]++; st.hit = true; }
      else if (!((pos.pin[1 - p] >> m) & 1)) { pos.pin[1 - p] |= 1 << m; st.pin = true; }
    }
  }
  return st;
}

export function afterStep(pos: Position, p: Player, from: number, die: number): Position {
  const q = clonePosition(pos);
  applyStep(q, p, from, die);
  return q;
}

export function hasAnyStep(pos: Position, p: Player, die: number): boolean {
  if (pos.n[p][BAR]) return canStep(pos, p, BAR, die);
  for (let i = 24; i >= 1; i--) if (pos.n[p][i] && canStep(pos, p, i, die)) return true;
  return false;
}

// ---- full-turn enumeration ------------------------------------------------

export interface Play { steps: Step[]; pos: Position }

// Linear hash with fixed integer coefficients; sums stay below 2^53 so they are exact.
const COEF: number[] = [];
{
  let s = 0x2545f491;
  const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };
  for (let i = 0; i < 104; i++) COEF.push(r() * 2 ** 14 + (r() & 0x3fff));
}
export function hashPosition(pos: Position): number {
  let h = 0;
  const [a, b] = pos.n;
  for (let i = 0; i < 26; i++) {
    if (a[i]) h += a[i] * COEF[i];
    if (b[i]) h += b[i] * COEF[26 + i];
  }
  if (pos.pin[0] | pos.pin[1]) {
    for (let i = 1; i < 25; i++) {
      if ((pos.pin[0] >> i) & 1) h += COEF[52 + i];
      if ((pos.pin[1] >> i) & 1) h += COEF[78 + i];
    }
  }
  return h;
}

function expand(level: Play[], p: Player, die: number): Play[] {
  const out: Play[] = [];
  const seen = new Set<number>();
  for (const pl of level) {
    const a = pl.pos.n[p];
    for (let from = a[BAR] ? 25 : 24; from >= 1; from--) {
      if (!a[from] || !canStep(pl.pos, p, from, die)) continue;
      const q = clonePosition(pl.pos);
      const st = applyStep(q, p, from, die);
      const h = hashPosition(q);
      if (seen.has(h)) continue;
      seen.add(h);
      out.push({ steps: [...pl.steps, st], pos: q });
    }
  }
  return out;
}

/** Plays `dice` in the given order as far as possible; returns the deepest non-empty level. */
function runSequence(start: Play[], p: Player, dice: number[]): { plays: Play[]; depth: number } {
  let level = start;
  let depth = 0;
  for (const d of dice) {
    const next = expand(level, p, d);
    if (!next.length) break;
    level = next;
    depth++;
  }
  return { plays: level, depth };
}

/**
 * Every distinct position reachable with a complete legal play of one ordinary roll:
 * as many dice as possible, and the higher one when only one of two can be used.
 * `dice` is either two different numbers or 1..4 equal ones.
 */
export function enumeratePlays(pos: Position, p: Player, dice: number[]): Play[] {
  const start: Play[] = [{ steps: [], pos }];
  if (dice.length !== 2 || dice[0] === dice[1]) return runSequence(start, p, dice).plays;
  const hi = Math.max(dice[0], dice[1]);
  const lo = Math.min(dice[0], dice[1]);
  const A = runSequence(start, p, [hi, lo]);
  const B = runSequence(start, p, [lo, hi]);
  if (A.depth === 2 || B.depth === 2) {
    const res = A.depth === 2 ? A.plays : [];
    if (B.depth === 2) {
      const seen = new Set(res.map((x) => hashPosition(x.pos)));
      for (const x of B.plays) if (!seen.has(hashPosition(x.pos))) res.push(x);
    }
    return res;
  }
  if (A.depth === 1) return A.plays; // only one die playable: the higher one
  return B.plays;
}

// ---- step-by-step legality (for the UI and for server validation) ----------

function maxDepth(pos: Position, p: Player, dice: number[]): number {
  if (!dice.length) return 0;
  const start: Play[] = [{ steps: [], pos }];
  if (dice.length === 2 && dice[0] !== dice[1]) {
    const d = runSequence(start, p, dice).depth;
    return d === 2 ? 2 : Math.max(d, runSequence(start, p, [dice[1], dice[0]]).depth);
  }
  return runSequence(start, p, dice).depth;
}

/** The dice that may be used right now. In a гюлбара chain the numbers go strictly in order. */
export function activeDice(remaining: number[], chain: boolean): number[] {
  if (!chain) return remaining;
  let k = 1;
  while (k < remaining.length && remaining[k] === remaining[0]) k++;
  return remaining.slice(0, k);
}

/** Single-checker moves that keep the whole roll playable as the rules require. */
export function legalSteps(pos: Position, p: Player, remaining: number[], chain = false): Step[] {
  const dice = activeDice(remaining, chain);
  if (!dice.length || pos.n[p][0] === CHECKERS) return [];
  const best = maxDepth(pos, p, dice);
  if (!best) return [];
  const out: Step[] = [];
  for (const die of new Set(dice)) {
    const rest = dice.slice();
    rest.splice(rest.indexOf(die), 1);
    for (let from = 25; from >= 1; from--) {
      if (!canStep(pos, p, from, die)) continue;
      const q = clonePosition(pos);
      const st = applyStep(q, p, from, die);
      if (1 + maxDepth(q, p, rest) === best) out.push(st);
    }
  }
  if (best === 1 && dice.length === 2 && dice[0] !== dice[1]) {
    const hi = Math.max(dice[0], dice[1]);
    const h = out.filter((s) => s.die === hi);
    if (h.length) return h;
  }
  return out;
}
