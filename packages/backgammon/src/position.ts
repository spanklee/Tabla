/**
 * Board representation shared by all three variants.
 *
 * Every player counts points in their OWN direction of travel:
 *   25 = bar, 24 = furthest point, 6..1 = home, 0 = borne off.
 * So "forward" is always `from - die`, whoever is moving. `mirror` converts one
 * player's point number to the other's name for the same physical triangle.
 */
export type Variant = 'standard' | 'tapa' | 'gulbara';
export type Player = 0 | 1;

export const VARIANTS: readonly Variant[] = ['standard', 'gulbara', 'tapa'];
export const OFF = 0;
export const BAR = 25;
export const CHECKERS = 15;

export interface Position {
  v: Variant;
  /** n[player][ownPoint] = number of that player's checkers. */
  n: [number[], number[]];
  /** Тапа only. Bit i of pin[player] = that player's checker on own point i is trapped. */
  pin: [number, number];
}

export interface Step {
  from: number;
  die: number;
  /** Own point reached, 0 when borne off. */
  to: number;
  hit?: boolean;
  pin?: boolean;
}

/** Contrary movement in standard/tapa; parallel movement half a lap apart in гюлбара. */
export function mirror(v: Variant, i: number): number {
  if (v === 'gulbara') return i > 12 ? i - 12 : i + 12;
  return 25 - i;
}

/** Physical triangle 0..23. 0..5 = player 0's home, player 0 travels 23 -> 0. */
export function toAbs(v: Variant, p: Player, own: number): number {
  return (p === 0 ? own : mirror(v, own)) - 1;
}
export function fromAbs(v: Variant, p: Player, abs: number): number {
  return p === 0 ? abs + 1 : mirror(v, abs + 1);
}

export function initialPosition(v: Variant): Position {
  const side = () => {
    const a = new Array<number>(26).fill(0);
    if (v === 'standard') { a[24] = 2; a[13] = 5; a[8] = 3; a[6] = 5; }
    else a[24] = CHECKERS;
    return a;
  };
  return { v, n: [side(), side()], pin: [0, 0] };
}

export function clonePosition(p: Position): Position {
  return { v: p.v, n: [p.n[0].slice(), p.n[1].slice()], pin: [p.pin[0], p.pin[1]] };
}

export function pipCount(pos: Position, p: Player): number {
  let s = 0;
  for (let i = 1; i <= 25; i++) s += i * pos.n[p][i];
  return s;
}

export function allHome(pos: Position, p: Player): boolean {
  const a = pos.n[p];
  return a[0] + a[1] + a[2] + a[3] + a[4] + a[5] + a[6] === CHECKERS;
}

/** True while the two sides can still interfere with one another. */
export function hasContact(pos: Position): boolean {
  if (pos.pin[0] || pos.pin[1]) return true;
  for (const p of [0, 1] as Player[]) {
    let hi = 25;
    while (hi > 0 && !pos.n[p][hi]) hi--;
    if (hi === 25) return true;
    for (let i = 1; i < hi; i++) if (pos.n[1 - p][mirror(pos.v, i)]) return true;
  }
  return false;
}

/** Throws when a position could not have come from a real game. */
export function assertValid(pos: Position): void {
  for (const p of [0, 1] as Player[]) {
    const a = pos.n[p];
    let s = 0;
    for (let i = 0; i <= 25; i++) {
      if (!Number.isInteger(a[i]) || a[i] < 0) throw new Error(`bad count at ${i}`);
      s += a[i];
    }
    if (s !== CHECKERS) throw new Error(`player ${p} has ${s} checkers`);
    if (pos.v !== 'standard' && a[BAR]) throw new Error('no bar in this variant');
    for (let i = 1; i <= 24; i++) {
      const o = pos.n[1 - p][mirror(pos.v, i)];
      const pinned = (pos.pin[p] >> i) & 1;
      if (pinned && (a[i] !== 1 || !o)) throw new Error(`bad pin at ${i}`);
      const oPinned = (pos.pin[1 - p] >> mirror(pos.v, i)) & 1;
      if (a[i] && o && !pinned && !oPinned) throw new Error(`shared point ${i} without a pin`);
      if (pinned && oPinned) throw new Error(`double pin at ${i}`);
    }
  }
}
