import { BAR, hasContact, mirror, pipCount, allHome } from '@tabla/backgammon';
import type { Player, Position } from '@tabla/backgammon';

export type Profile = 'adaptive' | 'balanced' | 'attack' | 'builder' | 'race';
export const PROFILES: readonly Profile[] = ['adaptive', 'balanced', 'attack', 'builder', 'race'];
export type Phase = 'opening' | 'contact' | 'priming' | 'holding' | 'race' | 'bearoff';

/** Readable features, all from `me`'s point of view after my move. */
export interface Features {
  /** Expected pips lost to a hit (обикновена) or number of trappable checkers weighted by risk (тапа). */
  risk: number;
  hits: number;      // enemy on the bar / enemy checkers trapped
  points: number;    // blocks in the zone the enemy still has to cross
  prime: number;     // longest run of consecutive blocks ahead of an enemy checker
  home: number;      // blocks in my home board
  lead: number;      // pip lead / 100
  stack: number;     // checkers piled above three on a point
  off: number;
}

export function features(pos: Position, me: Player): Features {
  const a = pos.n[me], b = pos.n[1 - me];
  const need = pos.v === 'gulbara' ? 1 : 2;
  let risk = 0, points = 0, home = 0, stack = 0, run = 0, prime = 0, enemyBehind = 0;
  // Count enemy checkers that still have to pass each of my points, walking in the enemy's direction.
  const order: number[] = [];
  for (let e = 24; e >= 1; e--) order.push(mirror(pos.v, e));
  enemyBehind = b[BAR];
  let seen = enemyBehind;
  order.forEach((own, k) => {
    const e = 24 - k;
    const block = a[own] >= need || (((pos.pin[1 - me] >> e) & 1) && a[own] > 0);
    if (block) {
      if (seen) { points++; run++; if (run > prime) prime = run; }
      if (own <= 6) home++;
    } else run = 0;
    seen += b[e];
    if (a[own] > 3) stack += a[own] - 3;
    if (pos.v !== 'gulbara' && a[own] === 1 && !block && !((pos.pin[me] >> own) & 1)) {
      // Shots at this blot: direct range counts most.
      let shots = 0;
      for (let d = 1; d <= 12; d++) {
        const f = e + d;
        if (f <= 25 && b[f] && !(f < 25 && ((pos.pin[1 - me] >> f) & 1))) shots += d <= 6 ? 11 + d : 3;
      }
      const cost = pos.v === 'standard' ? (25 - own) / 25 : own >= 7 || own <= 6 ? (25 - own) / 18 + 0.2 : 1;
      risk += (Math.min(shots, 30) / 36) * cost;
    }
  });
  let trapped = 0;
  if (pos.pin[1 - me]) for (let i = 1; i <= 24; i++) if ((pos.pin[1 - me] >> i) & 1) trapped += i / 24; // deeper = better
  return { risk, hits: pos.v === 'standard' ? b[BAR] : trapped, points, prime, home, lead: (pipCount(pos, (1 - me) as Player) - pipCount(pos, me)) / 100, stack, off: a[0] };
}

export function phaseOf(pos: Position, me: Player): Phase {
  if (!hasContact(pos)) return allHome(pos, me) ? 'bearoff' : 'race';
  const start = pos.v === 'standard' ? 167 : 360;
  if (pipCount(pos, me) > start * 0.88 && pipCount(pos, (1 - me) as Player) > start * 0.88) return 'opening';
  const f = features(pos, me);
  if (f.prime >= 4) return 'priming';
  if (f.lead < -0.2) return 'holding';
  return 'contact';
}

type Weights = Partial<Record<keyof Features, number>>;
/** Style leanings in points of equity per unit; small next to the learned evaluation. */
export const STYLE: Record<Exclude<Profile, 'adaptive'>, Weights> = {
  balanced: {},
  attack: { hits: 0.09, home: 0.02, points: 0.005 },
  builder: { prime: 0.03, points: 0.015, risk: -0.07, stack: -0.008 },
  race: { lead: 0.12, risk: -0.05, stack: -0.004, off: 0.01 },
};

/** The adaptive profile re-decides every turn from the board, the race and the variant. */
export function styleFor(profile: Profile, pos: Position, me: Player): Exclude<Profile, 'adaptive'> {
  if (profile !== 'adaptive') return profile;
  const ph = phaseOf(pos, me);
  if (ph === 'race' || ph === 'bearoff') return 'race';
  const f = features(pos, me);
  const them = features(pos, (1 - me) as Player);
  if (pos.v === 'gulbara') return ph === 'opening' || f.prime >= 3 ? 'builder' : f.lead > 0.35 ? 'race' : 'balanced';
  if (pos.v === 'tapa') return f.hits > 0 ? 'builder' : them.risk > 0.4 ? 'attack' : 'balanced';
  if (f.hits > 0 || (f.home >= 3 && f.home > them.home)) return 'attack';
  if (ph === 'priming') return 'builder';
  if (f.lead > 0.25) return 'race';
  return 'balanced';
}
export function styleBias(style: Exclude<Profile, 'adaptive'>, f: Features): number {
  const w = STYLE[style];
  let s = 0;
  for (const k in w) s += w[k as keyof Features]! * f[k as keyof Features];
  return s;
}

