import type { Player, Position, Variant } from '../src/index.ts';
/** Build a position from { ownPoint: count }; the remaining checkers are borne off. */
export function setup(v: Variant, a: Record<number, number>, b: Record<number, number>, pins: [number[], number[]] = [[], []]): Position {
  const side = (m: Record<number, number>) => {
    const n = new Array<number>(26).fill(0);
    let s = 0;
    for (const [k, c] of Object.entries(m)) { n[+k] = c; s += c; }
    n[0] += 15 - s;
    return n;
  };
  const bits = (x: number[]) => x.reduce((s, i) => s | (1 << i), 0);
  return { v, n: [side(a), side(b)], pin: [bits(pins[0]), bits(pins[1])] };
}
/** Reference generator: brute force over every order of play, no dedup, no cleverness. */
export function mulberry(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export type P = Player;
