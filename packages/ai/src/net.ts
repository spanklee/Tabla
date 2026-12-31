
import { hasContact } from '@tabla/backgammon';
import type { Player, Position } from '@tabla/backgammon';
import { exposure, structure } from './sight.ts';

/**
 * Small feed-forward evaluator (258 inputs -> 64 sigmoid -> 3 outputs) trained by self-play
 * (tools/train.cpp). It scores the position for player `q` who has JUST moved, i.e. the
 * opponent is on roll. Outputs: P(win), P(win by mars), P(lose by mars).
 */
export const HIDDEN = 64;
export const SIDE = 128;
export const INPUTS = SIDE * 2 + 2;
export const OUT = 3;
export const WEIGHTS = INPUTS * HIDDEN + (HIDDEN + 1) * OUT;
export type Eval = [win: number, mars: number, lostMars: number];

const idx = new Int16Array(192);
const val = new Float32Array(192);

/** Fills the sparse feature list and returns its length. `early` = гюлбара chain not yet unlocked. */
export function encode(pos: Position, q: Player, early: readonly [boolean, boolean]): number {
  let k = 0;
  for (let s = 0; s < 2; s++) {
    const p = (s === 0 ? q : 1 - q) as Player;
    const a = pos.n[p];
    const pin = pos.pin[p];
    const base = s * SIDE;
    let pips = 25 * a[25];
    for (let i = 1; i <= 24; i++) {
      const c = a[i];
      if (!c) continue;
      pips += c * i;
      const b = base + (i - 1) * 4;
      idx[k] = b; val[k++] = 1;
      if (c > 1) { idx[k] = b + 1; val[k++] = 1; }
      if (c > 2) { idx[k] = b + 2; val[k++] = 1; }
      if (c > 3) { idx[k] = b + 3; val[k++] = (c - 3) / 2; }
      if ((pin >> i) & 1) { idx[k] = base + 95 + i; val[k++] = 1; }
    }
    if (a[25]) { idx[k] = base + 120; val[k++] = a[25] / 2; }
    if (a[0]) { idx[k] = base + 121; val[k++] = a[0] / 15; }
    idx[k] = base + 122; val[k++] = pips / 200;
    if (early[p]) { idx[k] = base + 123; val[k++] = 1; }
    const x = exposure(pos, p);
    if (x.chance) { idx[k] = base + 124; val[k++] = x.chance; idx[k] = base + 125; val[k++] = x.cost; }
    const st = structure(pos, p);
    if (st.prime) { idx[k] = base + 126; val[k++] = st.prime / 6; }
    if (st.home) { idx[k] = base + 127; val[k++] = st.home / 6; }
  }
  if (hasContact(pos)) { idx[k] = INPUTS - 2; val[k++] = 1; }
  idx[k] = INPUTS - 1; val[k++] = 1;
  return k;
}

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const h = new Float64Array(HIDDEN + 1);
const out = new Float64Array(OUT);

function forward(w: Float32Array, k: number): void {
  h.fill(0);
  for (let j = 0; j < k; j++) {
    const o = idx[j] * HIDDEN, v = val[j];
    if (v === 1) for (let i = 0; i < HIDDEN; i++) h[i] += w[o + i];
    else for (let i = 0; i < HIDDEN; i++) h[i] += v * w[o + i];
  }
  for (let i = 0; i < HIDDEN; i++) h[i] = sig(h[i]);
  h[HIDDEN] = 1;
  const O = INPUTS * HIDDEN;
  for (let m = 0; m < OUT; m++) {
    let s = 0;
    const o = O + m * (HIDDEN + 1);
    for (let i = 0; i <= HIDDEN; i++) s += h[i] * w[o + i];
    out[m] = sig(s);
  }
}

export function evaluate(w: Float32Array, pos: Position, q: Player, early: readonly [boolean, boolean]): Eval {
  // Finished positions are known exactly.
  if (pos.n[q][0] === 15) return [1, pos.n[1 - q][0] ? 0 : 1, 0];
  if (pos.n[1 - q][0] === 15) return [0, 0, pos.n[q][0] ? 0 : 1];
  forward(w, encode(pos, q, early));
  return [out[0], pos.n[1 - q][0] ? 0 : out[1], pos.n[q][0] ? 0 : out[2]];
}
/** Cubeless equity in points, -2..2. */
export const equity = (e: Eval) => 2 * e[0] - 1 + e[1] - e[2];
export const flip = (e: Eval): Eval => [1 - e[0], e[2], e[1]];

/** One stochastic gradient step towards `target` (cross-entropy). */
export function learn(w: Float32Array, pos: Position, q: Player, early: readonly [boolean, boolean], target: Eval, lr: number): void {
  const k = encode(pos, q, early);
  forward(w, k);
  const O = INPUTS * HIDDEN;
  const g = new Float64Array(HIDDEN);
  for (let m = 0; m < OUT; m++) {
    const d = (target[m] - out[m]) * lr;
    const o = O + m * (HIDDEN + 1);
    for (let i = 0; i < HIDDEN; i++) g[i] += d * w[o + i];
    for (let i = 0; i <= HIDDEN; i++) w[o + i] += d * h[i];
  }
  for (let i = 0; i < HIDDEN; i++) g[i] *= h[i] * (1 - h[i]);
  for (let j = 0; j < k; j++) {
    const o = idx[j] * HIDDEN, v = val[j];
    for (let i = 0; i < HIDDEN; i++) w[o + i] += v * g[i];
  }
}

/** int8 per row with a float scale: ~18 KB per variant, base64 in weights.ts. */
export function unpack(b64: string): Float32Array {
  const bin = atob(b64);
  const raw = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const rows = INPUTS + OUT;
  const scale = new Float32Array(raw.buffer.slice(0, rows * 4));
  const q = new Int8Array(raw.buffer, rows * 4);
  const w = new Float32Array(WEIGHTS);
  for (let i = 0; i < WEIGHTS; i++) {
    const r = i < INPUTS * HIDDEN ? Math.floor(i / HIDDEN) : INPUTS + Math.floor((i - INPUTS * HIDDEN) / (HIDDEN + 1));
    w[i] = q[i] * scale[r];
  }
  return w;
}
export function pack(w: Float32Array): string {
  const rows = INPUTS + OUT;
  const row = (i: number) => (i < INPUTS * HIDDEN ? Math.floor(i / HIDDEN) : INPUTS + Math.floor((i - INPUTS * HIDDEN) / (HIDDEN + 1)));
  const scale = new Float32Array(rows);
  for (let i = 0; i < WEIGHTS; i++) scale[row(i)] = Math.max(scale[row(i)], Math.abs(w[i]) / 127);
  const buf = new Uint8Array(rows * 4 + WEIGHTS);
  buf.set(new Uint8Array(scale.buffer));
  const q = new Int8Array(buf.buffer, rows * 4);
  for (let i = 0; i < WEIGHTS; i++) q[i] = scale[row(i)] ? Math.round(w[i] / scale[row(i)]) : 0;
  let s = '';
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s);
}
