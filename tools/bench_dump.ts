/** Writes decision problems from self-play, for tools/bench_gnubg.py. node tools/bench_dump.ts <count> <file> */
import { writeFileSync } from 'node:fs';
import * as E from '../packages/backgammon/src/index.ts';
import { chooseTurn, seededRandom } from '../packages/ai/src/index.ts';
const [n, file] = [Number(process.argv[2] ?? 1000), process.argv[3] ?? 'bench.json'];
const rnd = seededRandom(20261231);
const src: E.ByteSource = (k) => Uint8Array.from({ length: k }, () => Math.floor(rnd() * 256));
const out: unknown[] = [];
while (out.length < n) {
  let g = E.newGame('standard');
  while (g.phase !== 'over' && out.length < n) {
    if (g.phase === 'opening') g = E.openingRoll(g, E.rollDice(src));
    else if (g.phase === 'roll') g = E.roll(g, E.rollDice(src));
    else {
      if (rnd() < 0.2) {
        const plays = E.enumeratePlays(g.pos, g.turn, g.remaining);
        if (plays.length > 1) out.push({ g, me: g.turn, plays: plays.map((p) => [p.pos.n[g.turn], p.pos.n[1 - g.turn]]) });
      }
      g = E.playTurn(g, chooseTurn(g, { level: rnd() < 0.5 ? 6 : 8, profile: 'balanced', rnd }).steps);
    }
  }
}
writeFileSync(file, JSON.stringify(out));
