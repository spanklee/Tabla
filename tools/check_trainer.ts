/** Proves the C++ trainer and the TypeScript engine agree. /tmp/train dump <v> w.f32 | node tools/check_trainer.ts <v> w.f32 */
import { readFileSync } from 'node:fs';
import { enumeratePlays } from '../packages/backgammon/src/index.ts';
import type { Player, Position, Variant } from '../packages/backgammon/src/index.ts';
import { equity, evaluate } from '../packages/ai/src/net.ts';
const v = process.argv[2] as Variant;
const b = readFileSync(process.argv[3]);
const w = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
let n = 0, plays = 0, worst = 0;
for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
  const f = line.split(' ').map(Number);
  const [me, d1, d2, t0, t1, p0, p1] = f;
  const pos: Position = { v, n: [f.slice(7, 33), f.slice(33, 59)], pin: [p0, p1] };
  const list = enumeratePlays(pos, me as Player, d1 === d2 ? [d1, d1, d1, d1] : [d1, d2]);
  if (list.length !== f[59]) throw new Error(`plays ${list.length} != ${f[59]}: ${line}`);
  const s = list.reduce((a, x) => a + equity(evaluate(w, x.pos, me as Player, [t0 < 3, t1 < 3])), 0);
  worst = Math.max(worst, Math.abs(s - f[60]) / list.length);
  n++; plays += list.length;
}
if (worst > 1e-3) throw new Error(`evaluation differs by ${worst}`);
console.log(`${v}: ${n} positions, ${plays} plays agree; largest evaluation difference ${worst.toExponential(1)}`);
