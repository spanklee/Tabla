import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import * as E from '../src/index.ts';

test('rejection sampling: every face owns exactly 42 of the 256 bytes', () => {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (let b = 0; b < 256; b++) c[E.byteToDie(b) ?? 0]++;
  assert.deepEqual(c, [4, 42, 42, 42, 42, 42, 42]);
});
test('600 000 crypto dice pass chi-square; pairs are independent', () => {
  let t = E.emptyTally();
  const pairs = new Array(36).fill(0);
  const N = 300000;
  for (let i = 0; i < N; i++) {
    const d = E.rollDice();
    t.faces[d[0] - 1]++; t.faces[d[1] - 1]++; t.rolls++;
    pairs[(d[0] - 1) * 6 + d[1] - 1]++;
  }
  assert.ok(E.verdict(t).p > 1e-6, JSON.stringify(t.faces));
  const chi = pairs.reduce((s, o) => s + (o - N / 36) ** 2 / (N / 36), 0);
  assert.ok(chi < 95, `pair chi2 ${chi}`); // 35 df, p ~ 1e-7
});
test('chi-square p-values match published quantiles (5 df)', () => {
  for (const [x, p] of [[1.145, 0.95], [4.351, 0.5], [9.236, 0.1], [11.07, 0.05], [15.086, 0.01], [20.515, 0.001]])
    assert.ok(Math.abs(E.chiSquareP(x) - p) < 0.0006, `${x}`);
});
test('sha256 and hmac agree with node:crypto', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 200]) {
    const b = new Uint8Array(randomBytes(n)), k = new Uint8Array(randomBytes(n));
    assert.equal(E.toHex(E.sha256(b)), createHash('sha256').update(b).digest('hex'));
    assert.equal(E.toHex(E.hmacSha256(k, b)), createHmac('sha256', k).update(b).digest('hex'));
  }
});
test('audit log verifies, and any tampering is caught', () => {
  const serverSeed = E.makeSeed();
  const s = { matchId: 'm1', clientSeeds: [E.makeSeed(), E.makeSeed()] as [string, string] };
  const rolls = Array.from({ length: 50 }, (_, id) => ({ id, dice: E.provableRoll(serverSeed, s, id), player: 0 as const }));
  const log: E.AuditLog = { ...s, commitment: E.commitmentOf(serverSeed), serverSeed, rolls };
  assert.ok(E.verifyAudit(log, { player: 0, seed: s.clientSeeds[0] }, log.commitment).ok);
  const bad = structuredClone(log);
  bad.rolls[7].dice = [(bad.rolls[7].dice[0] % 6) + 1, 1];
  assert.deepEqual(E.verifyAudit(bad).badRolls, [7]);
  assert.ok(!E.verifyAudit({ ...log, serverSeed: E.makeSeed() }).ok);
  assert.ok(!E.verifyAudit(log, { player: 1, seed: 'ff' }).ok);
  assert.ok(!E.verifyAudit(log, undefined, 'other').ok);
});
test('provable rolls are uniform too', () => {
  const seed = E.makeSeed(), s = { matchId: 'x', clientSeeds: ['a', 'b'] as [string, string] };
  let t = E.emptyTally();
  for (let i = 0; i < 30000; i++) t = E.addRoll(t, E.provableRoll(seed, s, i));
  assert.ok(E.verdict(t).p > 1e-6);
});
