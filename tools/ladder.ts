/** Measures the difficulty ladder: every level against the one below. node tools/ladder.ts <games> <gamesForLevel10> */
import { match } from './arena.ts';
import type { Variant } from '../packages/backgammon/src/index.ts';
const [n, n10, only] = [Number(process.argv[2] ?? 400), Number(process.argv[3] ?? 60), process.argv[4]];
for (const v of ['standard', 'gulbara', 'tapa'] as Variant[]) {
  if (only && v !== only) continue;
  for (let l = 2; l <= 10; l++) {
    const g = l === 10 ? n10 : n;
    const r = match(v, g, l, l - 1);
    console.log(`${v}\tL${l} vs L${l - 1}\t${(100 * r.win).toFixed(1)}%\tppg ${r.ppg.toFixed(3)}\t±${(100 / Math.sqrt(g)).toFixed(0)}%\t${r.msA.toFixed(1)} ms`);
  }
  const r = match(v, n10, 10, 1);
  console.log(`${v}\tL10 vs L1\t${(100 * r.win).toFixed(1)}%\tppg ${r.ppg.toFixed(3)}`);
}
