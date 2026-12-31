import { mirror } from '@tabla/backgammon';
import type { Player, Position } from '@tabla/backgammon';

const blot = new Int8Array(26);
const open = new Uint8Array(26);
const src = new Int8Array(16);
const res = { chance: 0, cost: 0 };
/**
 * Looks at all 36 rolls the opponent could throw next: the chance that at least one of my single
 * checkers is hit (or trapped), and how much that would cost, 1 = the furthest-travelled checker.
 * The returned object is reused.
 */
export function exposure(pos: Position, me: Player): { chance: number; cost: number } {
  res.chance = res.cost = 0;
  if (pos.v === 'gulbara') return res;
  const a = pos.n[me], b = pos.n[1 - me];
  const mine = pos.pin[me], theirs = pos.pin[1 - me];
  let any = false, ns = 0;
  for (let e = 24; e >= 1; e--) { // e = the attacker's own numbering
    const o = 25 - e, trapped = (theirs >> e) & 1;
    open[e] = a[o] < 2 && !(a[o] === 1 && trapped) ? 1 : 0;
    blot[e] = 0;
    if (a[o] === 1 && !((mine >> o) & 1) && !trapped) { blot[e] = pos.v === 'standard' ? 25 - o : o; any = true; }
    if (b[e] && !trapped) src[ns++] = e;
  }
  if (!any) return res;
  const bar = b[25];
  let best = 0;
  const at = (e: number) => { if (e >= 1 && blot[e] > best) best = blot[e]; };
  for (let x = 1; x <= 6; x++) for (let y = x; y <= 6; y++) {
    best = 0;
    if (x !== y) {
      if (bar) {
        at(25 - x); at(25 - y);
        if (bar === 1) {
          const ox = open[25 - x], oy = open[25 - y];
          if (ox || oy) at(25 - x - y);
          for (let k = 0; k < ns; k++) { if (ox) at(src[k] - y); if (oy) at(src[k] - x); }
        }
      } else for (let k = 0; k < ns; k++) {
        const f = src[k];
        at(f - x); at(f - y);
        if ((f - x >= 1 && open[f - x]) || (f - y >= 1 && open[f - y])) at(f - x - y);
      }
    } else {
      let m = 4;
      if (bar) {
        let f = 25;
        if (bar <= 4) for (let k = 0; k < 5 - bar; k++) { f -= x; at(f); if (f < 1 || !open[f]) break; }
        else at(25 - x);
        m = open[25 - x] ? 4 - bar : 0;
      }
      for (let k = 0; k < ns; k++) { let f = src[k]; for (let j = 0; j < m; j++) { f -= x; at(f); if (f < 1 || !open[f]) break; } }
    }
    if (best) { const w = (x === y ? 1 : 2) / 36; res.chance += w; res.cost += (w * best) / 24; }
  }
  return res;
}

const st = { prime: 0, home: 0 };
/** Longest wall still in front of an enemy checker, and points held at home. The returned object is reused. */
export function structure(pos: Position, me: Player): { prime: number; home: number } {
  const a = pos.n[me], b = pos.n[1 - me], need = pos.v === 'gulbara' ? 1 : 2;
  let seen = b[25], run = 0;
  st.prime = st.home = 0;
  for (let e = 24; e >= 1; e--) {
    const o = mirror(pos.v, e);
    if (a[o] >= need) { if (seen && ++run > st.prime) st.prime = run; if (o <= 6) st.home++; } else run = 0;
    seen += b[e];
  }
  return st;
}
