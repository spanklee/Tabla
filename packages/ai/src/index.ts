import { gameLegalSteps } from '@tabla/backgammon';
import type { GameState, Play, Player, Position, Step, Variant } from '@tabla/backgammon';
import { equity, evaluate, flip, unpack } from './net.ts';
import { allPlays, diceFor } from './plays.ts';
import { exposure } from './sight.ts';
import { features, phaseOf, styleBias, styleFor } from './tactics.ts';
import type { Phase, Profile } from './tactics.ts';
import standard from './weights/standard.ts';
import tapa from './weights/tapa.ts';
import gulbara from './weights/gulbara.ts';

export * from './tactics.ts';

const RAW: Record<Variant, string> = { standard, tapa, gulbara };
const cache: Partial<Record<Variant, Float32Array>> = {};
export const netFor = (v: Variant) => (cache[v] ??= unpack(RAW[v]));

export interface Level {
  /** Standard deviation of judgement error, in points of equity. */
  noise: number;
  /** Never plays a move that looks worse than the best one by more than this. Weak, but not senseless. */
  cap: number;
  /** 0 = judge the position after my move, 1 = also every reply, 2 = also my answer to it. */
  ply: 0 | 1 | 2;
  /** Candidate moves that are looked at deeper. */
  width: number;
  /** Dislike of leaving a checker open, beyond its real cost. Decides between close moves. */
  care: number;
}
export const LEVELS: readonly Level[] = [
  { noise: 0.65, cap: 0.6, ply: 0, width: 0, care: 0.02 },
  { noise: 0.36, cap: 0.4, ply: 0, width: 0, care: 0.08 },
  { noise: 0.2, cap: 0.26, ply: 0, width: 0, care: 0.05 },
  { noise: 0.105, cap: 0.15, ply: 0, width: 0, care: 0.06 },
  { noise: 0.07, cap: 0.105, ply: 0, width: 0, care: 0.06 },
  { noise: 0.045, cap: 0.075, ply: 0, width: 0, care: 0.05 },
  { noise: 0.026, cap: 0.05, ply: 0, width: 0, care: 0.04 },
  { noise: 0.02, cap: 0.04, ply: 1, width: 5, care: 0.03 },
  { noise: 0, cap: 0, ply: 1, width: 6, care: 0.02 },
  { noise: 0, cap: 0, ply: 2, width: 8, care: 0.02 },
];

export interface Decision { steps: Step[]; equity: number; style: Exclude<Profile, 'adaptive'>; phase: Phase; candidates: number }
export interface AiOptions {
  level: number;
  profile?: Profile;
  /** Randomness for human-like error only, never for dice. By default it is derived from the position, so the same turn is played the same way on every device. */
  rnd?: () => number;
}

export function seededRandom(seed: number): () => number {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

type Turns = readonly [number, number];
/** One number per situation: board, roll, turn and level. */
function situation(g: GameState, level: number): number {
  let h = level * 7919 + g.turn;
  const mix = (x: number) => { h = Math.imul(h ^ x, 0x01000193) >>> 0; h ^= h >>> 13; };
  for (const a of g.pos.n) a.forEach(mix);
  g.remaining.forEach(mix); g.pos.pin.forEach(mix); g.turns.forEach(mix);
  return h;
}
const early = (t: Turns): [boolean, boolean] => [t[0] < 3, t[1] < 3];
const bump = (t: Turns, p: Player): [number, number] => (p === 0 ? [t[0] + 1, t[1]] : [t[0], t[1] + 1]);

/** Equity for `me` after my move, averaged over all 21 rolls of the opponent. */
function lookahead(w: Float32Array, pos: Position, me: Player, turns: Turns, ply: number): number {
  if (pos.n[me][0] === 15) return equity(evaluate(w, pos, me, early(turns)));
  const op = (1 - me) as Player;
  const after = bump(turns, op);
  const e = early(after);
  const sc = (q: Position) => equity(evaluate(w, q, op, e));
  let sum = 0;
  for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) {
    const { dice, chain } = diceFor(pos.v, a, b, turns[op]);
    let best = -9, bp: Position | null = null;
    for (const x of allPlays(pos, op, dice, chain, sc, 1)) { const s = sc(x.pos); if (s > best) { best = s; bp = x.pos; } }
    if (ply > 1) best = lookahead(w, bp!, op, after, ply - 1);
    sum += (a === b ? 1 : 2) * best;
  }
  return -sum / 36;
}

/**
 * Chooses a complete turn. It receives only the public state (board and the dice already
 * rolled); there is no path by which it could see or influence a future roll.
 */
export function chooseTurn(g: GameState, opt: AiOptions): Decision {
  const me = g.turn;
  const L = LEVELS[Math.max(1, Math.min(10, opt.level)) - 1];
  const rnd = opt.rnd ?? seededRandom(situation(g, opt.level));
  const w = netFor(g.variant);
  const turns = bump(g.turns, me);
  const e = early(turns);
  const raw = (q: Position) => equity(evaluate(w, q, me, e));
  const style = styleFor(opt.profile ?? 'adaptive', g.pos, me);
  const phase = phaseOf(g.pos, me);
  const plays = allPlays(g.pos, me, g.remaining, g.chain, raw, 6);
  if (plays.length <= 1) return { steps: plays[0]?.steps ?? [], equity: plays[0] ? raw(plays[0].pos) : 0, style, phase, candidates: plays.length };
  const list = plays.map((x) => {
    const r = raw(x.pos);
    // Style and caution are tie-breakers: together they can move a score by only a few hundredths.
    const bias = Math.max(-0.02, Math.min(0.02, style === 'balanced' ? 0 : styleBias(style, features(x.pos, me)) * 0.3)) - L.care * exposure(x.pos, me).cost;
    const wins = x.pos.n[me][0] === 15 || (g.opts.mother && ((x.pos.pin[1 - me] >> 24) & 1) === 1 && !x.pos.n[me][24]);
    return { x, r, bias, s: wins ? 9 : r + bias };
  }).sort((p, q) => q.s - p.s);
  let top = list;
  if (L.ply && list[0].s < 9) {
    // Anything clearly worse at first glance is not worth the time.
    top = list.filter((c, i) => i < L.width && c.s > list[0].s - 0.18);
    for (let d = 1; d <= L.ply && top.length > 1; d++) {
      for (const c of top) { c.r = lookahead(w, c.x.pos, me, turns, d); c.s = c.r + c.bias; }
      top.sort((p, q) => q.s - p.s);
      if (d < L.ply) top = top.filter((c, i) => i < 3 && c.s > top[0].s - 0.05);
    }
  }
  let pick = top[0];
  if (L.noise && pick.s < 9) {
    let bs = -99;
    for (const c of top) { if (c.s < top[0].s - L.cap) break; const v = c.s + L.noise * gauss(rnd); if (v > bs) { bs = v; pick = c; } }
  }
  return { steps: pick.x.steps, equity: pick.r, style, phase, candidates: plays.length };
}

/** Equity for the player about to roll. */
export function onRollEquity(g: GameState): number {
  const op = (1 - g.turn) as Player;
  return equity(flip(evaluate(netFor(g.variant), g.pos, op, early(g.turns))));
}
/** Take when playing on costs less than the point a drop would. Doubles in a normal window. */
export const aiTakes = (g: GameState, level: number, rnd: () => number = Math.random) => -onRollEquity(g) + (level < 6 ? (rnd() - 0.5) * 0.3 : 0) > -0.62;
export const aiDoubles = (g: GameState, level: number, rnd: () => number = Math.random) => {
  const e = onRollEquity(g) + (level < 6 ? (rnd() - 0.5) * 0.3 : 0);
  return e > 0.45 && e < 1.05;
};

/** Suggest the strongest play, for the hint button. */
export const hint = (g: GameState): Step[] => (gameLegalSteps(g).length ? chooseTurn(g, { level: 9, profile: 'balanced', rnd: seededRandom(1) }).steps : []);
export type { Play };
