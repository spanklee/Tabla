import { CHECKERS, clonePosition, initialPosition } from './position.ts';
import type { Player, Position, Step, Variant } from './position.ts';
import { applyStep, hasAnyStep, legalSteps } from './moves.ts';

export interface GameOptions {
  /** Doubling cube. Only honoured in обикновена. */
  cube: boolean;
  /** Тапа: trapping the last checker on the enemy's starting point ("майка") wins a mars at once. */
  mother: boolean;
  /** Обикновена: count a backgammon as three points (international scoring). Off = оин/марс. */
  triple: boolean;
}
export const DEFAULT_OPTIONS: GameOptions = { cube: false, mother: false, triple: false };

export type Phase = 'opening' | 'roll' | 'move' | 'double' | 'over';
export type WinKind = 'single' | 'mars' | 'triple' | 'mother' | 'drop' | 'resign' | 'timeout' | 'draw';
export interface Result { winner: Player | null; kind: WinKind; points: number }
export type Dice = [number, number];

export interface GameState {
  variant: Variant;
  opts: GameOptions;
  pos: Position;
  /** Position at the start of the current turn, for undo and for server replay. */
  start: Position;
  turn: Player;
  phase: Phase;
  dice: Dice | null;
  remaining: number[];
  allDice: number[];
  /** Гюлбара: this roll climbs from its number up to the sixes. */
  chain: boolean;
  played: Step[];
  /** Completed turns per player; the гюлбара chain starts after three. */
  turns: [number, number];
  opening: Dice | null;
  cube: { value: number; owner: Player | null };
  result: Result | null;
}

export class RuleError extends Error {}
function need(ok: unknown, msg: string): asserts ok { if (!ok) throw new RuleError(msg); }
const isDie = (d: unknown) => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 6;
export const opponent = (p: Player): Player => (1 - p) as Player;

export function newGame(variant: Variant, opts: Partial<GameOptions> = {}): GameState {
  const pos = initialPosition(variant);
  const o = { ...DEFAULT_OPTIONS, ...opts };
  if (variant !== 'standard') { o.cube = false; o.triple = false; }
  if (variant !== 'tapa') o.mother = false;
  return {
    variant, opts: o, pos, start: pos, turn: 0, phase: 'opening', dice: null, remaining: [], allDice: [],
    chain: false, played: [], turns: [0, 0], opening: null, cube: { value: 1, owner: null }, result: null,
  };
}

/** One die each. A tie stays in 'opening' and must be rolled again. */
export function openingRoll(g: GameState, d: Dice): GameState {
  need(g.phase === 'opening', 'not opening');
  need(isDie(d[0]) && isDie(d[1]), 'bad dice');
  if (d[0] === d[1]) return { ...g, opening: d };
  const s: GameState = { ...g, opening: d, turn: d[0] > d[1] ? 0 : 1, phase: 'roll' };
  // Обикновена: the two opening dice are the first roll. Тапа and гюлбара: the winner rolls again.
  return g.variant === 'standard' ? beginMove(s, d) : s;
}

function beginMove(g: GameState, d: Dice): GameState {
  const dbl = d[0] === d[1];
  const chain = dbl && g.variant === 'gulbara' && g.turns[g.turn] >= 3;
  const dice: number[] = [];
  if (!dbl) dice.push(d[0], d[1]);
  else for (let n = d[0]; n <= (chain ? 6 : d[0]); n++) dice.push(n, n, n, n);
  return { ...g, phase: 'move', dice: d, remaining: dice, allDice: dice.slice(), chain, start: g.pos, played: [] };
}

/** `d` must come from a fair source: crypto on the device, or the server. */
export function roll(g: GameState, d: Dice): GameState {
  need(g.phase === 'roll', 'not time to roll');
  need(isDie(d[0]) && isDie(d[1]), 'bad dice');
  return beginMove(g, d);
}

export function gameLegalSteps(g: GameState): Step[] {
  return g.phase === 'move' ? legalSteps(g.pos, g.turn, g.remaining, g.chain) : [];
}

export function playStep(g: GameState, from: number, die: number): GameState {
  need(g.phase === 'move', 'not moving');
  need(gameLegalSteps(g).some((s) => s.from === from && s.die === die), `illegal step ${from}/${die}`);
  const pos = clonePosition(g.pos);
  const st = applyStep(pos, g.turn, from, die);
  const remaining = g.remaining.slice();
  remaining.splice(remaining.indexOf(die), 1);
  return { ...g, pos, remaining, played: [...g.played, st] };
}

export function undoStep(g: GameState): GameState {
  need(g.phase === 'move' && g.played.length > 0, 'nothing to undo');
  const steps = g.played.slice(0, -1);
  let s: GameState = { ...g, pos: g.start, remaining: g.allDice.slice(), played: [] };
  for (const st of steps) s = playStep(s, st.from, st.die);
  return s;
}

/**
 * Where the checker standing on `at` can be put back to, with the resulting state. Works for any
 * checker moved this turn, not only the last one, as long as the other moves remain legal without it.
 */
export function takeBacks(g: GameState, at: number): Map<number, GameState> {
  const out = new Map<number, GameState>();
  const search = (s: GameState, point: number) => {
    for (let i = s.played.length - 1; i >= 0; i--) {
      const st = s.played[i];
      if (st.to !== point || out.has(st.from)) continue;
      let r: GameState = { ...s, pos: s.start, remaining: s.allDice.slice(), played: [] };
      try { s.played.forEach((x, j) => { if (j !== i) r = playStep(r, x.from, x.die); }); } catch { continue; }
      out.set(st.from, r);
      search(r, st.from);
    }
  };
  if (g.phase === 'move') search(g, at);
  return out;
}

/** Combined moves of one checker, keyed by destination; shortest dice sequence wins. */
export function destinations(g: GameState, from: number): Map<number, Step[]> {
  const out = new Map<number, Step[]>();
  let layer: { g: GameState; at: number; path: Step[] }[] = [{ g, at: from, path: [] }];
  while (layer.length) {
    const next: typeof layer = [];
    for (const node of layer) {
      for (const s of gameLegalSteps(node.g)) {
        if (s.from !== node.at) continue;
        const path = [...node.path, s];
        const seen = out.has(s.to);
        if (!seen) out.set(s.to, path);
        if (s.to > 0 && !seen) next.push({ g: playStep(node.g, s.from, s.die), at: s.to, path });
      }
    }
    layer = next;
  }
  return out;
}

export const canConfirm = (g: GameState) => g.phase === 'move' && gameLegalSteps(g).length === 0;

function motherTrapped(pos: Position, p: Player): boolean {
  return ((pos.pin[p] >> 24) & 1) === 1;
}

function finish(g: GameState, winner: Player | null, kind: WinKind, mult: number): GameState {
  return { ...g, phase: 'over', result: { winner, kind, points: mult * g.cube.value } };
}

function winMultiplier(g: GameState, w: Player): { kind: WinKind; mult: number } {
  const l = g.pos.n[1 - w];
  if (l[0] > 0) return { kind: 'single', mult: 1 };
  if (g.opts.triple) {
    let deep = l[25];
    for (let i = 19; i <= 24; i++) deep += l[i];
    if (deep) return { kind: 'triple', mult: 3 };
  }
  return { kind: 'mars', mult: 2 };
}

/** Ends the turn. Refused while any part of the roll can still be played. */
export function confirmTurn(g: GameState): GameState {
  need(canConfirm(g), 'roll not fully played');
  const me = g.turn;
  const turns: [number, number] = [g.turns[0], g.turns[1]];
  turns[me]++;
  const s: GameState = { ...g, turns, turn: opponent(me), phase: 'roll', dice: null, remaining: [], allDice: [], chain: false, start: g.pos, played: [] };
  if (g.pos.n[me][0] === CHECKERS) {
    const w = winMultiplier(s, me);
    return finish(s, me, w.kind, w.mult);
  }
  if (g.opts.mother) {
    const t0 = motherTrapped(g.pos, 0);
    const t1 = motherTrapped(g.pos, 1);
    if (t0 && t1) return finish(s, null, 'draw', 0);
    for (const [trapped, victim] of [[t0, 0], [t1, 1]] as [boolean, Player][]) {
      // Decided only once the captor's own starting point is clear, so it cannot be trapped in reply.
      if (trapped && g.pos.n[1 - victim][24] === 0) return finish(s, opponent(victim), 'mother', 2);
    }
  }
  let alive = false;
  for (let d = 1; d <= 6 && !alive; d++) alive = hasAnyStep(g.pos, 0, d) || hasAnyStep(g.pos, 1, d);
  if (!alive) return finish(s, null, 'draw', 0);
  return s;
}

// ---- doubling cube ----------------------------------------------------------

export const canDouble = (g: GameState) =>
  g.opts.cube && g.phase === 'roll' && g.cube.value < 64 && (g.cube.owner === null || g.cube.owner === g.turn);

export function offerDouble(g: GameState): GameState {
  need(canDouble(g), 'cannot double');
  return { ...g, phase: 'double' };
}
export function answerDouble(g: GameState, take: boolean): GameState {
  need(g.phase === 'double', 'no double offered');
  if (!take) return finish(g, g.turn, 'drop', 1);
  return { ...g, phase: 'roll', cube: { value: g.cube.value * 2, owner: opponent(g.turn) } };
}

/** Resignation or a lost clock. Costs a mars if the loser has borne nothing off. */
export function forfeit(g: GameState, loser: Player, kind: 'resign' | 'timeout' = 'resign'): GameState {
  need(g.phase !== 'over', 'already over');
  return finish(g, opponent(loser), kind, g.pos.n[loser][0] > 0 ? 1 : 2);
}

/** Replays a whole turn. Used by the server so a client can never invent a move. */
export function playTurn(g: GameState, steps: { from: number; die: number }[]): GameState {
  let s = g;
  for (const st of steps) s = playStep(s, st.from, st.die);
  return confirmTurn(s);
}
