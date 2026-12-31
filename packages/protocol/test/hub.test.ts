import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameLegalSteps, playStep, verifyAudit } from '@tabla/backgammon';
import type { AuditLog, GameState } from '@tabla/backgammon';
import { Hub, OnlineClient, hubConnector, parseClientMessage } from '../src/index.ts';
import type { ServerMessage, Ticket } from '../src/index.ts';

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => unknown, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await tick(); } };
const fullTurn = (g: GameState) => { const st = []; let s = g; for (let l = gameLegalSteps(s); l.length; l = gameLegalSteps(s)) { st.push({ from: l[0].from, die: l[0].die }); s = playStep(s, l[0].from, l[0].die); } return st; };

/** Raw connection, to act as a hostile client. */
function raw(hub: Hub) {
  const log: ServerMessage[] = [];
  const c = hub.connect((m) => log.push(structuredClone(m)));
  const last = <T extends ServerMessage['t']>(t: T) => log.findLast((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  return { log, last, send: (m: unknown) => c.receive(m), close: () => c.close() };
}
function pair(hub: Hub, variant = 'standard') {
  const a = raw(hub), b = raw(hub);
  for (const [x, n] of [[a, 'Ана'], [b, 'Боби']] as const) { x.send({ t: 'hello', v: 1, name: n }); x.send({ t: 'queue', variant, cube: false }); }
  const id = a.last('match')!.info.matchId;
  return { a, b, id, seed: () => { a.send({ t: 'seed', matchId: id, seed: 'a'.repeat(64) }); b.send({ t: 'seed', matchId: id, seed: 'b'.repeat(64) }); } };
}

test('commitment is published before any client seed, and dice wait for both seeds', () => {
  const { a, b, id, seed } = pair(new Hub());
  assert.match(a.last('match')!.info.commitment, /^[0-9a-f]{64}$/);
  assert.equal(a.last('match')!.info.commitment, b.last('match')!.info.commitment);
  a.send({ t: 'roll', matchId: id, seq: 0 });
  assert.equal(a.last('error')!.code, 'stale');
  assert.equal(a.last('event'), undefined);
  seed();
  assert.equal(a.last('sync')!.game.phase, 'move');
  assert.ok(!JSON.stringify(a.log).includes('serverSeed'), 'secret seed must not leak during play');
  a.send({ t: 'resign', matchId: id });
});

test('server refuses illegal, incomplete, out-of-turn, stale and malformed input without changing state', () => {
  const { a, b, id, seed } = pair(new Hub());
  seed();
  const s = a.last('sync')!;
  const me = s.game.turn === 0 ? a : b, other = me === a ? b : a;
  const good = fullTurn(s.game);
  const code = (x: typeof a) => x.last('error')!.code;
  other.send({ t: 'turn', matchId: id, seq: s.seq, steps: good }); assert.equal(code(other), 'not_your_turn');
  me.send({ t: 'turn', matchId: id, seq: s.seq, steps: [{ from: 24, die: 6 }, { from: 24, die: 6 }, { from: 24, die: 6 }] }); assert.equal(code(me), 'illegal');
  me.send({ t: 'turn', matchId: id, seq: s.seq, steps: good.slice(0, 1) }); assert.equal(code(me), 'illegal');
  me.send({ t: 'turn', matchId: id, seq: s.seq - 1, steps: good }); assert.equal(code(me), 'stale');
  me.send({ t: 'roll', matchId: id, seq: s.seq }); assert.equal(code(me), 'illegal');
  me.send({ t: 'turn', matchId: id, seq: s.seq, steps: [{ from: 13, die: 7 }] }); assert.equal(code(me), 'bad_message');
  me.send({ t: 'turn', matchId: id, seq: s.seq, dice: [6, 6], steps: 'x' }); assert.equal(code(me), 'bad_message');
  me.send(null); me.send([]); me.send({ t: '__proto__' });
  assert.deepEqual(a.last('sync')!.game.pos, s.game.pos);
  assert.equal(a.last('sync')!.seq, s.seq);
  me.send({ t: 'turn', matchId: id, seq: s.seq, steps: good });
  assert.equal(a.last('sync')!.game.turn, 1 - s.game.turn);
  me.send({ t: 'turn', matchId: id, seq: s.seq, steps: good }); // replayed packet
  assert.equal(code(me), 'stale');
  a.send({ t: 'resign', matchId: id });
});

test('client-supplied dice are dropped by the parser', () => {
  assert.deepEqual(parseClientMessage({ t: 'roll', matchId: 'x', seq: 1, dice: [6, 6] }), { t: 'roll', matchId: 'x', seq: 1 });
  assert.equal(parseClientMessage({ t: 'hello', v: 1, name: '<b>Иво</b>' + 'x'.repeat(50) })!.t, 'hello');
});

for (const variant of ['standard', 'tapa', 'gulbara'] as const) {
  test(`${variant}: full match over the client state machine, both sides verify the audit log`, async () => {
    let saved: AuditLog | null = null;
    const hub = new Hub({ onFinished: (l) => { saved = l; } });
    const cs = ['Ана', 'Боби'].map((n) => new OnlineClient(hubConnector(hub), n));
    for (const c of cs) {
      let done = -1;
      c.onChange = (s) => {
        const g = s.game;
        if (s.status !== 'playing' || !g || g.turn !== s.match!.you || s.seq === done) return;
        if (g.phase === 'roll') { done = s.seq; c.roll(); } else if (g.phase === 'move') { done = s.seq; c.turn(fullTurn(g)); }
      };
      c.find({ t: 'queue', variant, cube: false });
    }
    await until(() => cs.every((c) => c.state.audit), 20000);
    for (const c of cs) { assert.equal(c.state.status, 'over'); assert.ok(c.state.audit!.check.ok); }
    assert.ok(verifyAudit(saved!).ok);
    assert.ok(saved!.rolls.length > 15);
  });
}

test('private room, reconnect with token, and state recovery', async () => {
  const hub = new Hub({ graceMs: 3000 });
  const a = new OnlineClient(hubConnector(hub), 'Ана'), b = new OnlineClient(hubConnector(hub), 'Боби');
  a.find({ t: 'create', variant: 'tapa', opts: { mother: true } });
  await until(() => a.state.roomCode);
  b.find({ t: 'join', code: a.state.roomCode!.toLowerCase() });
  await until(() => a.state.status === 'playing' && b.state.status === 'playing' && a.state.game?.phase === 'roll');
  assert.equal(a.state.match!.opts.mother, true);
  const before = a.state.game;
  (a as unknown as { tr: { close(): void } }).tr.close();
  assert.equal(a.state.status, 'reconnecting');
  await until(() => !b.state.opponentOnline);
  await until(() => a.state.status === 'playing' && b.state.opponentOnline);
  assert.deepEqual(a.state.game, before);
  a.resign();
  await until(() => a.state.audit && b.state.audit);
  assert.equal(b.state.game!.result!.winner, b.state.match!.you);
});

test('a restarted app returns to its match with the saved ticket and can still verify the dice', async () => {
  const hub = new Hub();
  const a = new OnlineClient(hubConnector(hub), 'Ана'), b = new OnlineClient(hubConnector(hub), 'Боби');
  let ticket: Ticket | null = null;
  a.onTicket = (t) => { ticket = t; };
  for (const c of [a, b]) c.find({ t: 'queue', variant: 'gulbara', cube: false });
  await until(() => a.state.game?.phase === 'roll');
  const saved = structuredClone(ticket!), before = a.state.game;
  a.close();
  const again = new OnlineClient(hubConnector(hub), 'Ана');
  again.onTicket = (t) => { ticket = t; };
  again.resume(saved);
  await until(() => again.state.status === 'playing');
  assert.deepEqual(again.state.game, before);
  b.resign();
  await until(() => again.state.audit);
  assert.ok(again.state.audit!.check.ok);
  assert.equal(ticket, null);
});

test('wrong room code is reported', async () => {
  const c = new OnlineClient(hubConnector(new Hub()), 'Ана');
  c.find({ t: 'join', code: 'NOPE22' });
  await until(() => c.state.error === 'no_room');
  c.close();
});

test('idle player: server plays legal turns, then forfeits; leaver loses after the grace period', async () => {
  const { a, seed } = pair(new Hub({ turnMs: 8, maxStrikes: 2 }));
  seed();
  await until(() => a.last('audit'));
  assert.ok(a.log.some((m) => m.t === 'event' && m.ev.kind === 'turn' && m.ev.auto));
  const over = a.last('event')!.ev;
  assert.ok(over.kind === 'over' && over.result.kind === 'timeout');
  const p = pair(new Hub({ graceMs: 20 }));
  p.seed(); p.a.close();
  assert.equal(p.b.last('presence')!.online, false);
  await until(() => p.b.last('audit'));
  assert.equal((p.b.last('event')!.ev as { result: { winner: number } }).result.winner, 1);
});
