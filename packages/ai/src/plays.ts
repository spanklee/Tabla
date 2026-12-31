import { activeDice, enumeratePlays, hashPosition } from '@tabla/backgammon';
import type { Play, Player, Position } from '@tabla/backgammon';

/**
 * All complete plays for a roll. A гюлбара chain can be up to 24 checker moves, so there each
 * number is enumerated in full and only the `beam` best positions go on to the next number.
 */
export function allPlays(pos: Position, p: Player, dice: number[], chain: boolean, score: (q: Position) => number, beam: number): Play[] {
  if (!chain) return enumeratePlays(pos, p, dice);
  let level: Play[] = [{ steps: [], pos }];
  let rest = dice;
  while (rest.length) {
    const run = activeDice(rest, true);
    const next: Play[] = [];
    const seen = new Set<number>();
    let complete = false;
    for (const pl of level) for (const x of enumeratePlays(pl.pos, p, run)) {
      const full = x.steps.length === run.length;
      const h = hashPosition(x.pos) + (full ? 0.5 : 0);
      if (seen.has(h)) continue;
      seen.add(h);
      if (full) complete = true;
      next.push({ steps: [...pl.steps, ...x.steps], pos: x.pos });
    }
    rest = rest.slice(run.length);
    // Plays that failed to finish this number end here; they stay candidates but cannot continue.
    const len = Math.max(...next.map((x) => x.steps.length));
    if (!complete) return next;
    const stopped = next.filter((x) => x.steps.length < len);
    const going = next.filter((x) => x.steps.length === len);
    if (!rest.length) return [...going, ...stopped];
    const top = going.map((x) => [score(x.pos), x] as const).sort((a, b) => b[0] - a[0]).slice(0, beam).map((x) => x[1]);
    level = top;
  }
  return level;
}
export function diceFor(v: Position['v'], a: number, b: number, turnsDone: number): { dice: number[]; chain: boolean } {
  if (a !== b) return { dice: [a, b], chain: false };
  const chain = v === 'gulbara' && turnsDone >= 3;
  const dice: number[] = [];
  for (let n = a; n <= (chain ? 6 : a); n++) dice.push(n, n, n, n);
  return { dice, chain };
}
