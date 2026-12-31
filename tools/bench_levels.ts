/** Average equity lost per decision, by level, against GNU Backgammon's scores. node tools/bench_levels.ts bench.scored.json [levels] */
import { readFileSync } from 'node:fs';
import { hashPosition } from '../packages/backgammon/src/index.ts';
import * as E from '../packages/backgammon/src/index.ts';
import { chooseTurn, seededRandom } from '../packages/ai/src/index.ts';
import { exposure } from '../packages/ai/src/sight.ts';
import type { Profile } from '../packages/ai/src/index.ts';
type P = { g: E.GameState; plays: [number[], number[]][]; loss: number[] };
const data = JSON.parse(readFileSync(process.argv[2], 'utf8')) as P[];
const levels = (process.argv[3] ?? '1,2,3,4,5,6,7,8,9,10').split(',').map(Number);
for (const profile of (process.argv[4] ?? 'adaptive').split(',') as Profile[]) for (const level of levels) {
  const rnd = seededRandom(1);
  let risk = 0, ref = 0, sum = 0, big = 0, huge = 0, n = 0;
  for (const d of level === 10 ? data.slice(0, 400) : data) {
    let s = d.g;
    for (const x of chooseTurn(d.g, { level, profile, rnd }).steps) s = E.playStep(s, x.from, x.die);
    const h = hashPosition(s.pos), me = d.g.turn;
    const i = d.plays.findIndex(([a, b]) => hashPosition({ v: 'standard', n: me ? [b, a] : [a, b], pin: [0, 0] }) === h);
    const l = d.loss[i];
    const open = ([a, b]: [number[], number[]]) => exposure({ v: 'standard', n: me ? [b, a] : [a, b], pin: [0, 0] }, me).chance;
    risk += open(d.plays[i]); ref += open(d.plays[d.loss.indexOf(Math.min(...d.loss))]);
    sum += l; n++; if (l > 0.08) big++; if (l > 0.2) huge++;
  }
  console.log(`${profile}\tL${level}\t${((1000 * sum) / n).toFixed(1)} mEq/ход\tгрешки>0.08 ${((100 * big) / n).toFixed(1)}%\t>0.2 ${((100 * huge) / n).toFixed(1)}%\tшанс да бъде ударен ${((100 * risk) / n).toFixed(1)}% (съдията ${((100 * ref) / n).toFixed(1)}%)`);
}
