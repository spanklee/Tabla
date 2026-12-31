import {
  RuleError, answerDouble, canConfirm, commitmentOf, confirmTurn, forfeit, gameLegalSteps, makeSeed, newGame, offerDouble,
  openingRoll, opponent, playStep, playTurn, provableRoll, roll,
} from '@tabla/backgammon';
import type { AuditLog, GameOptions, GameState, Player, RollRecord, Variant } from '@tabla/backgammon';
import { PROTOCOL_VERSION, parseClientMessage } from './messages.ts';
import type { ErrorCode, MatchEvent, ServerMessage, WireStep } from './messages.ts';

export interface HubConfig {
  turnMs: number;
  /** How long a disconnected player keeps the seat. */
  graceMs: number;
  seedMs: number;
  /** Turns the server plays for an idle player before the game is forfeited. */
  maxStrikes: number;
  onFinished?: (log: AuditLog, game: GameState) => void;
}
export const DEFAULT_CONFIG: HubConfig = { turnMs: 60_000, graceMs: 60_000, seedMs: 15_000, maxStrikes: 2 };

type Send = (m: ServerMessage) => void;
interface Session { token: string; name: string; send: Send | null; match: Match | null; drop?: Timer }
type Timer = ReturnType<typeof setTimeout>;

const CODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE[b % CODE.length]).join('');

/**
 * Authoritative match server, independent of the transport. apps/server binds it to WebSocket;
 * the web app's practice server binds it to an in-memory pipe. Clients send intentions only:
 * dice are drawn here and every step is replayed through the same rules engine.
 */
export class Hub {
  readonly cfg: HubConfig;
  private sessions = new Map<string, Session>();
  private queues = new Map<string, Session>();
  private rooms = new Map<string, { host: Session; variant: Variant; opts: Partial<GameOptions> }>();
  constructor(cfg: Partial<HubConfig> = {}) { this.cfg = { ...DEFAULT_CONFIG, ...cfg }; }

  stats() { return { players: this.sessions.size, waiting: this.queues.size, rooms: this.rooms.size }; }

  /** Attach a connection. `receive` takes already JSON-parsed input, trusted or not. */
  connect(send: Send): { receive(raw: unknown): void; close(): void } {
    let s: Session | null = null;
    const err = (code: ErrorCode, message: string) => send({ t: 'error', code, message });
    return {
      receive: (raw) => {
        const m = parseClientMessage(raw);
        if (!m) return err('bad_message', 'Malformed message');
        if (m.t === 'ping') return send({ t: 'pong' });
        if (m.t === 'hello') {
          if (m.v !== PROTOCOL_VERSION) return err('version', 'Update the app');
          if (s) return err('busy', 'Already signed in');
          const old = m.token ? this.sessions.get(m.token) : undefined;
          s = old ?? { token: makeSeed(), name: m.name || 'Играч', send: null, match: null };
          if (m.name) s.name = m.name;
          clearTimeout(s.drop);
          s.send = send; // a second tab takes over from the first
          this.sessions.set(s.token, s);
          send({ t: 'welcome', token: s.token, name: s.name });
          s.match?.reconnected(s);
          return;
        }
        if (!s || s.send !== send) return err('no_match', 'Say hello first');
        const me = s;
        switch (m.t) {
          case 'leave': this.unlist(me); return send({ t: 'left' });
          case 'queue': {
            if (me.match) return err('busy', 'Already in a match');
            this.unlist(me);
            const key = `${m.variant}:${m.cube}`;
            const other = this.queues.get(key);
            if (!other) { this.queues.set(key, me); return send({ t: 'queued' }); }
            this.queues.delete(key);
            return this.start(other, me, m.variant, { cube: m.cube });
          }
          case 'create': {
            if (me.match) return err('busy', 'Already in a match');
            this.unlist(me);
            let code = randomCode();
            while (this.rooms.has(code)) code = randomCode();
            this.rooms.set(code, { host: me, variant: m.variant, opts: m.opts });
            return send({ t: 'room', code });
          }
          case 'join': {
            const r = this.rooms.get(m.code);
            if (!r || r.host === me) return err('no_room', 'No such room');
            if (me.match) return err('busy', 'Already in a match');
            this.unlist(me);
            this.rooms.delete(m.code);
            return this.start(r.host, me, r.variant, r.opts);
          }
          default: {
            const g = me.match;
            if (!g || g.id !== m.matchId) return err('no_match', 'Not in that match');
            try {
              const who = g.seat(me);
              if (m.t === 'seed') g.seed(who, m.seed);
              else if (m.t === 'resign') g.resign(who);
              else g.act(who, m);
            } catch (e) {
              if (e instanceof Refused) err(e.code, e.message);
              else if (e instanceof RuleError) err('illegal', e.message);
              else throw e;
              g.sync(me);
            }
          }
        }
      },
      close: () => {
        if (!s || s.send !== send) return;
        const me = s;
        me.send = null;
        this.unlist(me);
        if (me.match) me.match.disconnected(me);
        else me.drop = setTimeout(() => this.sessions.delete(me.token), this.cfg.graceMs);
      },
    };
  }

  private unlist(s: Session) {
    for (const [k, x] of this.queues) if (x === s) this.queues.delete(k);
    for (const [k, r] of this.rooms) if (r.host === s) this.rooms.delete(k);
  }
  private start(a: Session, b: Session, v: Variant, opts: Partial<GameOptions>) {
    const m = new Match(this.cfg, [a, b], v, opts, () => {
      for (const p of [a, b]) { p.match = null; if (!p.send) this.sessions.delete(p.token); }
    });
    a.match = b.match = m;
    m.announce();
  }
}

class Refused extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string) { super(message); this.code = code; }
}

class Match {
  readonly id = makeSeed().slice(0, 16);
  private serverSeed = makeSeed();
  private commitment = commitmentOf(this.serverSeed);
  private seeds: [string | null, string | null] = [null, null];
  private rolls: RollRecord[] = [];
  private game: GameState;
  private seq = 0;
  private strikes: [number, number] = [0, 0];
  private clock?: Timer;
  private deadline = 0;
  private grace: [Timer | undefined, Timer | undefined] = [undefined, undefined];
  private cfg: HubConfig;
  private who: [Session, Session];
  private done: () => void;

  constructor(cfg: HubConfig, who: [Session, Session], v: Variant, opts: Partial<GameOptions>, done: () => void) {
    this.cfg = cfg; this.who = who; this.done = done;
    this.game = newGame(v, opts);
  }
  seat(s: Session): Player { return this.who[0] === s ? 0 : 1; }
  private info(p: Player) {
    return { matchId: this.id, you: p, variant: this.game.variant, opts: this.game.opts, opponent: this.who[1 - p].name, commitment: this.commitment };
  }
  announce() {
    for (const p of [0, 1] as Player[]) this.who[p].send?.({ t: 'match', info: this.info(p), resumed: false });
    this.clock = setTimeout(() => {
      for (const s of this.who) s.send?.({ t: 'cancelled', matchId: this.id });
      this.close();
    }, this.cfg.seedMs);
  }
  /** The commitment is already public by now, so the server seed can no longer be changed. */
  seed(p: Player, seed: string) {
    if (this.seeds[p]) throw new Refused('stale', 'Seed already set');
    this.seeds[p] = seed;
    if (!this.seeds[1 - p]) return;
    clearTimeout(this.clock);
    this.emit({ kind: 'start' });
    while (this.game.phase === 'opening') {
      const r = this.draw(null);
      this.game = openingRoll(this.game, r.dice);
      this.emit({ kind: 'opening', rollId: r.id, dice: r.dice });
    }
    this.restartClock();
  }
  private draw(player: Player | null): RollRecord {
    const id = this.rolls.length;
    const dice = provableRoll(this.serverSeed, { matchId: this.id, clientSeeds: this.seeds as [string, string] }, id);
    const r = { id, dice, player };
    this.rolls.push(r);
    return r;
  }
  act(p: Player, m: { t: 'roll'; seq: number } | { t: 'double'; seq: number } | { t: 'turn'; seq: number; steps: WireStep[] } | { t: 'answer'; seq: number; take: boolean }) {
    if (this.game.phase === 'opening') throw new Refused('stale', 'Not started');
    if (m.seq !== this.seq) throw new Refused('stale', 'State has moved on');
    const actor = this.game.phase === 'double' ? opponent(this.game.turn) : this.game.turn;
    if (p !== actor) throw new Refused('not_your_turn', 'Not your turn');
    this.strikes[p] = 0;
    if (m.t === 'roll') this.doRoll();
    else if (m.t === 'turn') this.doTurn(m.steps, false);
    else if (m.t === 'double') { this.game = offerDouble(this.game); this.emit({ kind: 'double', player: p }); }
    else { this.game = answerDouble(this.game, m.take); this.emit({ kind: 'answer', player: p, take: m.take }); }
    this.after();
  }
  private doRoll() {
    if (this.game.phase !== 'roll') throw new RuleError('not time to roll'); // before a roll id is spent
    const p = this.game.turn;
    const r = this.draw(p);
    this.game = roll(this.game, r.dice);
    this.emit({ kind: 'rolled', rollId: r.id, dice: r.dice, player: p });
  }
  private doTurn(steps: WireStep[], auto: boolean) {
    const player = this.game.turn;
    this.game = playTurn(this.game, steps); // throws on anything illegal or incomplete
    this.emit({ kind: 'turn', player, steps, auto });
  }
  resign(p: Player) {
    if (this.game.phase === 'over') return;
    this.game = forfeit(this.game, p);
    this.after();
  }
  private after() { if (this.game.phase === 'over') this.finish(); else this.restartClock(); }
  private restartClock() {
    clearTimeout(this.clock);
    this.deadline = Date.now() + this.cfg.turnMs;
    this.clock = setTimeout(() => this.timeout(), this.cfg.turnMs);
    // The message that caused this carried the old deadline; send the fresh one.
    for (const s of this.who) this.sync(s);
  }
  private timeout() {
    const g = this.game;
    const p = g.phase === 'double' ? opponent(g.turn) : g.turn;
    if (++this.strikes[p] > this.cfg.maxStrikes) { this.game = forfeit(g, p, 'timeout'); return this.finish(); }
    if (g.phase === 'double') { this.game = answerDouble(g, false); this.emit({ kind: 'answer', player: p, take: false }); return this.after(); }
    if (g.phase === 'roll') this.doRoll();
    let s = this.game;
    const steps: WireStep[] = [];
    while (!canConfirm(s)) { const x = gameLegalSteps(s)[0]; steps.push({ from: x.from, die: x.die }); s = playStep(s, x.from, x.die); }
    confirmTurn(s);
    this.doTurn(steps, true);
    this.after();
  }
  private msLeft() { return Math.max(0, this.deadline - Date.now()); }
  private emit(ev: MatchEvent) {
    this.seq++;
    for (const s of this.who) s.send?.({ t: 'event', matchId: this.id, seq: this.seq, ev, game: this.game, msLeft: this.msLeft() });
  }
  sync(s: Session) { s.send?.({ t: 'sync', matchId: this.id, seq: this.seq, game: this.game, msLeft: this.msLeft() }); }
  disconnected(s: Session) {
    const p = this.seat(s);
    this.who[1 - p].send?.({ t: 'presence', matchId: this.id, online: false, graceMs: this.cfg.graceMs });
    this.grace[p] = setTimeout(() => { if (this.game.phase !== 'over') { this.game = forfeit(this.game, p, 'timeout'); this.finish(); } }, this.cfg.graceMs);
  }
  reconnected(s: Session) {
    const p = this.seat(s);
    clearTimeout(this.grace[p]);
    s.send?.({ t: 'match', info: this.info(p), resumed: this.seeds[p] !== null });
    if (this.seq) this.sync(s);
    this.who[1 - p].send?.({ t: 'presence', matchId: this.id, online: true, graceMs: 0 });
  }
  private finish() {
    this.emit({ kind: 'over', result: this.game.result! });
    // Seeds may be missing if someone left before the start; there were no rolls to audit then.
    const log: AuditLog = { matchId: this.id, clientSeeds: [this.seeds[0] ?? '', this.seeds[1] ?? ''], commitment: this.commitment, serverSeed: this.serverSeed, rolls: this.rolls };
    for (const s of this.who) s.send?.({ t: 'audit', matchId: this.id, log });
    this.cfg.onFinished?.(log, this.game);
    this.close();
  }
  private close() { clearTimeout(this.clock); this.grace.forEach(clearTimeout); this.done(); }
}
