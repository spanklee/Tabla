import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '@tabla/backgammon';
import type { GameState, Variant } from '@tabla/backgammon';
import { LEVELS, PROFILES, chooseTurn, features, phaseOf, seededRandom, styleFor } from '../src/index.ts';
import { exposure } from '../src/sight.ts';
import { setup } from '../../backgammon/test/helpers.ts';

const seeded = (seed: number): E.ByteSource => { const r = seededRandom(seed); return (n) => Uint8Array.from({ length: n }, () => Math.floor(r() * 256)); };
function playGame(v: Variant, a: Parameters<typeof chooseTurn>[1], b: Parameters<typeof chooseTurn>[1], seed: number) {
  const dice = seeded(seed);
  let g: GameState = E.newGame(v, { mother: seed % 2 === 0 });
  const log: string[] = [];
  while (g.phase !== 'over') {
    if (g.phase === 'opening') g = E.openingRoll(g, E.rollDice(dice));
    else if (g.phase === 'roll') g = E.roll(g, E.rollDice(dice));
    else { const d = chooseTurn(g, g.turn ? b : a); log.push(JSON.stringify(d.steps)); g = E.playTurn(g, d.steps); E.assertValid(g.pos); }
  }
  return { g, log };
}
test('there are ten levels, each at least as careful as the one below', () => {
  assert.equal(LEVELS.length, 10);
  for (let i = 1; i < 10; i++) { assert.ok(LEVELS[i].noise <= LEVELS[i - 1].noise); assert.ok(LEVELS[i].cap <= LEVELS[i - 1].cap); assert.ok(LEVELS[i].ply >= LEVELS[i - 1].ply); }
});
test('without a seed the same turn is always played the same way', () => {
  const g = E.openingRoll(E.newGame('standard'), [6, 4]);
  for (let level = 1; level <= 8; level++) assert.deepEqual(chooseTurn(g, { level }).steps, chooseTurn(structuredClone(g), { level }).steps);
});
test('exposure counts the rolls that hit', () => {
  // One blot six pips in front of a single enemy point: 11 direct sixes, plus 5-1, 4-2, 2-2 and 3-3 over open points.
  const p = setup('standard', { 10: 1, 1: 14 }, { 21: 2, 1: 13 });
  assert.ok(Math.abs(exposure(p, 0).chance - 17 / 36) < 1e-6, String(exposure(p, 0).chance * 36));
  assert.equal(exposure(setup('gulbara', { 10: 1, 1: 14 }, { 1: 15 }), 0).chance, 0);
});
test('every level and profile plays complete legal games in all variants', () => {
  for (const v of E.VARIANTS) for (let l = 1; l <= 9; l++) playGame(v, { level: l, profile: PROFILES[l % 5] }, { level: 10 - l, profile: 'adaptive' }, l);
});
test('same seed, same game', () => {
  const run = () => playGame('standard', { level: 2, rnd: seededRandom(7) }, { level: 6, rnd: seededRandom(8) }, 42).log;
  assert.deepEqual(run(), run());
});
test('higher levels win clearly', () => {
  for (const v of E.VARIANTS) {
    let w = 0;
    for (let k = 0; k < 60; k++) { const flip = k % 2; const r = playGame(v, { level: flip ? 1 : 8 }, { level: flip ? 8 : 1 }, 1000 + k).g.result!; if (r.winner === flip) w++; }
    assert.ok(w >= 45, `${v}: ${w}/60`);
  }
});
test('the plan follows the board', () => {
  const race = setup('standard', { 5: 8, 4: 7 }, { 5: 8, 4: 7 });
  assert.equal(phaseOf(race, 0), 'bearoff');
  assert.equal(styleFor('adaptive', race, 0), 'race');
  const onBar = setup('standard', { 6: 3, 5: 3, 4: 3, 13: 6 }, { 25: 1, 6: 5, 13: 9 });
  assert.equal(styleFor('adaptive', onBar, 0), 'attack');
  assert.equal(styleFor('builder', onBar, 0), 'builder');
  const wall = setup('standard', { 7: 2, 6: 3, 5: 2, 4: 2, 13: 6 }, { 24: 2, 6: 5, 13: 8 });
  assert.ok(features(wall, 0).prime >= 4);
  assert.equal(phaseOf(wall, 0), 'priming');
});
