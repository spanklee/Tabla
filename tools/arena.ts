/** Plays levels/profiles against each other. node tools/arena.ts <variant> <games> <A> <B> [profA] [profB] */
import * as E from '../packages/backgammon/src/index.ts';
import type { GameState, Player, Variant } from '../packages/backgammon/src/index.ts';
import { chooseTurn } from '../packages/ai/src/index.ts';
import type { Profile } from '../packages/ai/src/index.ts';

export function match(v: Variant, games: number, la: number, lb: number, pa: Profile = 'adaptive', pb: Profile = 'adaptive') {
  let wins = 0, pts = 0, draws = 0;
  const ms = [0, 0], n = [0, 0];
  for (let k = 0; k < games; k++) {
    const A: Player = k % 2 ? 1 : 0;
    let g: GameState = E.newGame(v);
    while (g.phase !== 'over') {
      if (g.phase === 'opening') g = E.openingRoll(g, E.rollDice());
      else if (g.phase === 'roll') g = E.roll(g, E.rollDice());
      else {
        const s = g.turn === A ? 0 : 1;
        const t = performance.now();
        const d = chooseTurn(g, s ? { level: lb, profile: pb } : { level: la, profile: pa });
        ms[s] += performance.now() - t; n[s]++;
        g = E.playTurn(g, d.steps);
      }
    }
    const r = g.result!;
    if (r.winner === null) draws++;
    else if (r.winner === A) { wins++; pts += r.points; } else pts -= r.points;
  }
  return { win: wins / (games - draws), ppg: pts / games, draws, msA: ms[0] / n[0], msB: ms[1] / n[1] };
}
if (process.argv[1]?.endsWith('arena.ts')) {
  const [v, g, a, b, pa, pb] = process.argv.slice(2);
  const r = match(v as Variant, +g, +a, +b, pa as Profile, pb as Profile);
  console.log(`${v} L${a}${pa ? ':' + pa : ''} vs L${b}${pb ? ':' + pb : ''}  win ${(r.win * 100).toFixed(1)}%  ppg ${r.ppg.toFixed(3)}  draws ${r.draws}  ms ${r.msA.toFixed(1)}/${r.msB.toFixed(1)}`);
}
