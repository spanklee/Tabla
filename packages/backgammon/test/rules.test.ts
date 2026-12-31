import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/index.ts';
import type { GameState, Position, Variant, Player } from '../src/index.ts';
import { setup, mulberry } from './helpers.ts';

const inMove = (pos: Position, dice: E.Dice, turn: Player = 0, extra: Partial<GameState> = {}): GameState =>
  E.roll({ ...E.newGame(pos.v), pos, start: pos, turn, phase: 'roll', ...extra }, dice);
const has = (s: E.Step[], from: number, die: number) => s.some((x) => x.from === from && x.die === die);

describe('board geometry', () => {
  test('starting layouts', () => {
    const s = E.initialPosition('standard');
    assert.equal(E.pipCount(s, 0), 167);
    assert.equal(E.pipCount(s, 1), 167);
    for (const v of E.VARIANTS) E.assertValid(E.initialPosition(v));
    assert.equal(E.initialPosition('tapa').n[0][24], 15);
  });
  test('standard and tapa run in opposite directions, gulbara in the same one', () => {
    for (const v of E.VARIANTS) {
      const a = E.toAbs(v, 1, 10), b = E.toAbs(v, 1, 9);
      assert.equal(b - a, v === 'gulbara' ? -1 : 1, v);
      assert.equal(E.toAbs(v, 0, 9) - E.toAbs(v, 0, 10), -1);
      for (let i = 1; i <= 24; i++) assert.equal(E.mirror(v, E.mirror(v, i)), i);
    }
  });
  test('gulbara starts are diagonal, half a lap apart', () => {
    assert.equal(E.toAbs('gulbara', 0, 24), 23);
    assert.equal(E.toAbs('gulbara', 1, 24), 11);
  });
});

describe('Обикновена', () => {
  test('a point held by two is closed, a blot is hit and goes to the bar', () => {
    const p = setup('standard', { 13: 2, 6: 13 }, { 19: 1, 20: 2, 6: 12 }); // own 6 and 5 for player 0
    const q = setup('standard', { 13: 2, 3: 13 }, { 15: 1, 16: 2, 6: 12 }); // blot on our 10, block on our 9
    assert.equal(p.n[1][19], 1);
    const g = inMove(q, [3, 4]);
    assert.ok(has(E.gameLegalSteps(g), 13, 3));
    assert.ok(!has(E.gameLegalSteps(g), 13, 4));
    const h = E.playStep(g, 13, 3);
    assert.equal(h.played[0].hit, true);
    assert.equal(h.pos.n[1][E.BAR], 1);
    E.assertValid(h.pos);
  });
  test('must enter from the bar before anything else', () => {
    const p = setup('standard', { 25: 1, 13: 14 }, { 6: 15 }); // enemy 6 = our 19, i.e. die 6 blocked
    const g = inMove(p, [6, 2]);
    assert.deepEqual(E.gameLegalSteps(g).map((s) => [s.from, s.die]), [[25, 2]]);
    const g2 = E.playStep(g, 25, 2);
    assert.ok(has(E.gameLegalSteps(g2), 13, 6));
  });
  test('a closed board means no move and the turn may be confirmed', () => {
    const p = setup('standard', { 25: 1, 6: 14 }, { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 8: 3 });
    const g = inMove(p, [5, 3]);
    assert.equal(E.gameLegalSteps(g).length, 0);
    assert.equal(E.confirmTurn(g).turn, 1);
  });
  test('both dice must be used when some order allows it', () => {
    // From 10: the 1 leads to 9; then a 4 lands on 5. Playing 4 first (to 6) is blocked.
    const p = setup('standard', { 10: 1 }, { 19: 2, 24: 2 }); // our 6 and our 1 are blocked
    const g = inMove(p, [4, 1]);
    assert.deepEqual(E.gameLegalSteps(g).map((s) => s.die), [1]);
  });
  test('when only one of two dice can be played it must be the higher', () => {
    // One checker on 12. 5 -> 7, 2 -> 10; afterwards our 5 is blocked, so never both.
    const p = setup('standard', { 12: 1 }, { 20: 2 });
    const g = inMove(p, [5, 2]);
    assert.deepEqual(E.gameLegalSteps(g).map((s) => [s.from, s.die]), [[12, 5]]);
    assert.throws(() => E.playStep(g, 12, 2), E.RuleError);
  });
  test('doubles give four moves', () => {
    let g = inMove(setup('standard', { 24: 4 }, { 1: 1 }), [2, 2]);
    for (let i = 0; i < 4; i++) { assert.ok(!E.canConfirm(g)); g = E.playStep(g, E.gameLegalSteps(g)[0].from, 2); }
    assert.ok(E.canConfirm(g));
  });
  test('bearing off: exact, larger die from the highest point only, never with a checker outside', () => {
    const p = setup('standard', { 5: 1, 3: 2 }, { 1: 1 });
    assert.ok(E.canStep(p, 0, 5, 6));
    assert.ok(!E.canStep(p, 0, 3, 6));
    assert.ok(!E.canStep(p, 0, 3, 4));
    assert.ok(E.canStep(p, 0, 3, 3));
    assert.ok(!E.canStep(setup('standard', { 7: 1, 3: 2 }, { 1: 1 }), 0, 3, 3));
    assert.ok(!E.canStep(setup('standard', { 25: 1, 3: 2 }, { 1: 1 }), 0, 3, 3));
  });
  test('scoring: single, mars, optional backgammon, cube', () => {
    const win = (b: Record<number, number>, opts = {}, cube = 1) => {
      const pos = setup('standard', { 1: 1 }, b);
      const base = E.newGame('standard', opts);
      let g = E.roll({ ...base, pos, start: pos, phase: 'roll', cube: { value: cube, owner: null } }, [1, 2]);
      g = E.playStep(g, 1, E.gameLegalSteps(g)[0].die);
      return E.confirmTurn(g).result!;
    };
    assert.deepEqual(win({ 1: 3 }), { winner: 0, kind: 'single', points: 1 });
    assert.deepEqual(win({ 6: 15 }), { winner: 0, kind: 'mars', points: 2 });
    assert.equal(win({ 24: 2, 6: 13 }).points, 2);
    assert.equal(win({ 24: 2, 6: 13 }, { triple: true }).points, 3);
    assert.equal(win({ 6: 15 }, {}, 4).points, 8);
  });
  test('opening: tie rerolls, higher die starts and plays both dice', () => {
    let g = E.openingRoll(E.newGame('standard'), [3, 3]);
    assert.equal(g.phase, 'opening');
    g = E.openingRoll(g, [2, 5]);
    assert.equal(g.turn, 1);
    assert.equal(g.phase, 'move');
    assert.deepEqual(g.remaining, [2, 5]);
    assert.equal(E.openingRoll(E.newGame('tapa'), [6, 1]).phase, 'roll');
  });
  test('doubling cube ownership', () => {
    let g: GameState = { ...E.newGame('standard', { cube: true }), phase: 'roll' };
    g = E.answerDouble(E.offerDouble(g), true);
    assert.deepEqual(g.cube, { value: 2, owner: 1 });
    assert.ok(!E.canDouble(g));
    const d = E.answerDouble(E.offerDouble({ ...g, turn: 1 }), false);
    assert.deepEqual(d.result, { winner: 1, kind: 'drop', points: 2 });
    assert.ok(!E.canDouble({ ...E.newGame('tapa', { cube: true }), phase: 'roll' }));
  });
});

describe('Тапа', () => {
  test('landing on a lone checker traps it in place; nobody goes to the bar', () => {
    const p = setup('tapa', { 13: 2, 1: 13 }, { 15: 1, 1: 14 }); // enemy blot on our 10
    const g = E.playStep(inMove(p, [3, 6]), 13, 3);
    assert.equal(g.played[0].pin, true);
    assert.equal(g.pos.n[1][15], 1);
    assert.equal(g.pos.n[1][E.BAR], 0);
    assert.ok(!E.canStep(g.pos, 1, 15, 2), 'trapped checker is frozen');
    E.assertValid(g.pos);
  });
  test('captor plus prisoner is a closed point for the prisoner side, open for the captor', () => {
    const p = setup('tapa', { 10: 1, 12: 1, 1: 13 }, { 15: 1, 18: 1, 1: 13 }, [[], [15]]);
    E.assertValid(p);
    assert.ok(!E.canStep(p, 1, 18, 3), 'cannot join own prisoner');
    assert.ok(E.canStep(p, 0, 12, 2), 'captor may reinforce');
  });
  test('the prisoner is released only when the last captor leaves', () => {
    const p = setup('tapa', { 10: 2, 1: 13 }, { 15: 1, 1: 14 }, [[], [15]]);
    const one = E.afterStep(p, 0, 10, 2);
    assert.ok(!E.canStep(one, 1, 15, 1));
    const two = E.afterStep(one, 0, 10, 2);
    assert.equal(two.pin[1], 0);
    assert.ok(E.canStep(two, 1, 15, 1));
  });
  test('two enemy checkers block', () => {
    assert.ok(!E.canStep(setup('tapa', { 13: 1 }, { 15: 2 }), 0, 13, 3));
  });
  test('a trapped home checker stops a larger die from bearing off lower checkers', () => {
    const p = setup('tapa', { 5: 1, 3: 2 }, { 20: 1 }, [[5], []]);
    E.assertValid(p);
    assert.ok(!E.canStep(p, 0, 5, 5));
    assert.ok(!E.canStep(p, 0, 3, 6));
    assert.ok(E.canStep(p, 0, 3, 3));
  });
  test('no bearing off while a checker is trapped outside home', () => {
    assert.ok(!E.canStep(setup('tapa', { 9: 1, 3: 2 }, { 16: 1 }, [[9], []]), 0, 3, 3));
  });
  test('mother rule: wins at once only when own start is clear; both trapped is a draw', () => {
    const play = (own: Record<number, number>, mother: boolean) => {
      const pos = setup('tapa', own, { 24: 1, 5: 14 }); // enemy mother alone on our 1
      const base = E.newGame('tapa', { mother });
      let g: GameState = E.roll({ ...base, pos, start: pos, phase: 'roll' }, [2, 1]);
      g = E.playStep(E.playStep(g, 3, 2), 9, 1);
      return E.confirmTurn(g);
    };
    assert.deepEqual(play({ 3: 1, 9: 14 }, true).result, { winner: 0, kind: 'mother', points: 2 });
    assert.equal(play({ 3: 1, 9: 14 }, false).result, null);
    assert.equal(play({ 3: 1, 9: 13, 24: 1 }, true).result, null);
    const pos = setup('tapa', { 24: 1, 3: 1, 9: 13 }, { 24: 1, 1: 1, 5: 13 }, [[24], []]);
    let g: GameState = E.roll({ ...E.newGame('tapa', { mother: true }), pos, start: pos, phase: 'roll' }, [2, 1]);
    g = E.confirmTurn(E.playStep(E.playStep(g, 3, 2), 9, 1));
    assert.deepEqual(g.result, { winner: null, kind: 'draw', points: 0 });
  });
});

describe('Гюлбара', () => {
  test('one checker closes a point; there is no hitting and no bar', () => {
    const p = setup('gulbara', { 24: 15 }, { [E.mirror('gulbara', 21)]: 1, 1: 14 });
    assert.ok(!E.canStep(p, 0, 24, 3));
    assert.ok(E.canStep(p, 0, 24, 2));
  });
  test('first three doubles are ordinary, from the fourth turn they climb to sixes', () => {
    const base: GameState = { ...E.newGame('gulbara'), phase: 'roll' };
    assert.deepEqual(E.roll({ ...base, turns: [2, 9] }, [4, 4]).remaining, [4, 4, 4, 4]);
    const g = E.roll({ ...base, turns: [3, 0] }, [4, 4]);
    assert.deepEqual(g.remaining, [4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6]);
    assert.ok(g.chain);
    assert.equal(E.roll({ ...base, turns: [3, 0] }, [1, 1]).remaining.length, 24);
  });
  test('chain numbers are played in order and stop at the first that cannot be completed', () => {
    const pos = setup('gulbara', { 24: 5 }, { [E.mirror('gulbara', 15)]: 1 }); // 5s: 24->19->14; 19->... ; our 15 closed
    let g: GameState = E.roll({ ...E.newGame('gulbara'), pos, start: pos, phase: 'roll', turns: [5, 5] }, [5, 5]);
    assert.ok(E.gameLegalSteps(g).every((s) => s.die === 5));
    for (let i = 0; i < 4; i++) g = E.playStep(g, 24, 5);
    assert.ok(E.gameLegalSteps(g).every((s) => s.die === 6));
    const stuck = setup('gulbara', { 24: 15 }, { [E.mirror('gulbara', 19)]: 1 });
    const h = E.roll({ ...E.newGame('gulbara'), pos: stuck, start: stuck, phase: 'roll', turns: [5, 5] }, [5, 5]);
    assert.equal(E.gameLegalSteps(h).length, 0, '5s blocked, so the 6s are lost too');
    assert.equal(E.confirmTurn(h).turn, 1);
  });
  test('bears off only with all fifteen home', () => {
    assert.ok(!E.canStep(setup('gulbara', { 7: 1, 6: 14 }, { 24: 15 }), 0, 6, 6));
    assert.ok(E.canStep(setup('gulbara', { 6: 15 }, { 24: 15 }), 0, 6, 6));
  });
});

/** Independent brute force: every order, no dedup. */
function brute(pos: Position, p: Player, dice: number[]): Map<string, number> {
  const res: { key: string; n: number; last: number }[] = [];
  const rec = (q: Position, rest: number[], n: number, last: number) => {
    let any = false;
    rest.forEach((d, i) => {
      if (rest.indexOf(d) !== i) return;
      for (let f = 25; f >= 1; f--) if (E.canStep(q, p, f, d)) {
        any = true;
        rec(E.afterStep(q, p, f, d), rest.filter((_, j) => j !== i), n + 1, d);
      }
    });
    if (!any) res.push({ key: JSON.stringify([q.n, q.pin]), n, last });
  };
  rec(pos, dice, 0, 0);
  const best = Math.max(...res.map((r) => r.n));
  let ok = res.filter((r) => r.n === best);
  if (best === 1 && dice.length === 2 && dice[0] !== dice[1]) {
    const hi = Math.max(...dice);
    if (ok.some((r) => r.last === hi)) ok = ok.filter((r) => r.last === hi);
  }
  return new Map(ok.map((r) => [r.key, 1]));
}

describe('taking a move back', () => {
  test('any placed checker can return, not only the last one', () => {
    let g = inMove(E.initialPosition('standard'), [3, 1]);
    g = E.playStep(E.playStep(g, 8, 3), 6, 1); // both on 5
    const b = E.takeBacks(g, 5);
    assert.deepEqual([...b.keys()].sort(), [6, 8]);
    assert.deepEqual(b.get(8)!.played.map((x) => x.from), [6]);
    assert.deepEqual(b.get(8)!.remaining, [3]);
    E.assertValid(b.get(8)!.pos);
  });
  test('a checker that moved twice can go back one or two steps; untouched checkers cannot', () => {
    let g = inMove(E.initialPosition('standard'), [6, 5]);
    g = E.playStep(E.playStep(g, 24, 6), 18, 5);
    assert.deepEqual([...E.takeBacks(g, 13).keys()].sort((a, b) => a - b), [18, 24]);
    assert.deepEqual(E.takeBacks(g, 13).get(24)!.pos, E.initialPosition('standard'));
    assert.equal(E.takeBacks(g, 8).size, 0);
  });
  test('refused when a later move depended on it', () => {
    const p = setup('standard', { 25: 1, 13: 14 }, { 1: 15 });
    const g = E.playStep(E.playStep(inMove(p, [3, 2]), 25, 3), 13, 2);
    assert.equal(E.takeBacks(g, 22).size, 0);
    assert.equal(E.takeBacks(g, 11).size, 1);
  });
});

describe('whole games', () => {
  for (const v of E.VARIANTS) {
    test(`${v}: 300 random games stay valid, finish, and agree with brute force`, () => {
      const rnd = mulberry(v.length * 7919);
      const d = (): E.Dice => [1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6)];
      let checked = 0, undo = 0;
      for (let k = 0; k < 300; k++) {
        let g = E.newGame(v as Variant, { mother: k % 2 === 0 });
        let guard = 0;
        while (g.phase !== 'over') {
          assert.ok(++guard < 3000, 'game must terminate');
          if (g.phase === 'opening') { g = E.openingRoll(g, d()); continue; }
          if (g.phase === 'roll') { g = E.roll(g, d()); 
            if (!g.chain && rnd() < 0.05 && g.remaining.length === 2) {
              const a = new Set(E.enumeratePlays(g.pos, g.turn, g.remaining).map((x) => JSON.stringify([x.pos.n, x.pos.pin])));
              assert.deepEqual([...a].sort(), [...brute(g.pos, g.turn, g.remaining).keys()].sort());
              checked++;
            }
            continue;
          }
          const ls = E.gameLegalSteps(g);
          if (!ls.length) { g = E.confirmTurn(g); E.assertValid(g.pos); continue; }
          const s = ls[Math.floor(rnd() * ls.length)];
          const n = E.playStep(g, s.from, s.die);
          if (rnd() < 0.02) { assert.deepEqual(E.undoStep(n), g); undo++; }
          g = n;
        }
      }
      assert.ok(checked > 200 && undo > 50);
    });
  }
  test('step-by-step play reaches exactly the enumerated positions, doubles included', () => {
    const rnd = mulberry(5);
    for (const v of E.VARIANTS) for (let k = 0; k < 25; k++) {
      let g = E.openingRoll(E.newGame(v), [2, 1]);
      for (let t = 0; t < 6 + k; t++) {
        if (g.phase === 'over') break;
        if (g.phase === 'roll') g = E.roll(g, [1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6)]);
        for (let ls = E.gameLegalSteps(g); ls.length; ls = E.gameLegalSteps(g)) { const s = ls[Math.floor(rnd() * ls.length)]; g = E.playStep(g, s.from, s.die); }
        g = E.confirmTurn(g);
      }
      if (g.phase !== 'roll') continue;
      const die = 1 + (k % 6);
      const h = E.roll({ ...g, turns: [0, 0] }, [die, die]);
      const reach = new Set<number>();
      const seen = new Set<number>();
      const walk = (s: GameState) => {
        const key = E.hashPosition(s.pos) * 8 + s.remaining.length;
        if (seen.has(key)) return;
        seen.add(key);
        const ls = E.gameLegalSteps(s);
        if (!ls.length) reach.add(E.hashPosition(s.pos));
        for (const x of ls) walk(E.playStep(s, x.from, x.die));
      };
      walk(h);
      assert.deepEqual([...reach].sort(), E.enumeratePlays(h.pos, h.turn, h.remaining).map((x) => E.hashPosition(x.pos)).sort());
    }
  });
});
