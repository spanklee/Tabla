import { makeSeed, verifyAudit } from '@tabla/backgammon';
import type { AuditLog, AuditResult, GameOptions, GameState, Variant } from '@tabla/backgammon';
import { PROTOCOL_VERSION } from './messages.ts';
import type { ClientMessage, ErrorCode, MatchEvent, MatchInfo, ServerMessage, WireStep } from './messages.ts';
import type { Hub } from './hub.ts';

export interface Transport { send(m: ClientMessage): void; close(): void }
export interface TransportHandlers { open(): void; message(m: ServerMessage): void; close(): void }
export type Connector = (h: TransportHandlers) => Transport;

export const webSocketConnector = (url: string): Connector => (h) => {
  const ws = new WebSocket(url);
  ws.onopen = () => h.open();
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } h.message(m); };
  ws.onclose = () => h.close();
  return { send: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }, close: () => ws.close() };
};
/** In-memory pipe to a Hub in the same process. Messages are cloned, as on a real wire. */
export const hubConnector = (hub: Hub): Connector => (h) => {
  let open = true;
  const c = hub.connect((m) => { const x = structuredClone(m); setTimeout(() => open && h.message(x), 0); });
  setTimeout(() => open && h.open(), 0);
  return { send: (m) => { if (open) c.receive(structuredClone(m)); }, close: () => { if (open) { open = false; c.close(); h.close(); } } };
};

/**
 * idle -> connecting -> lobby -> queued | hosting -> seeding -> playing -> over
 *                ^---- reconnecting <----- (any connected state loses the socket)
 */
export type OnlineStatus = 'idle' | 'connecting' | 'lobby' | 'queued' | 'hosting' | 'seeding' | 'playing' | 'reconnecting' | 'over' | 'failed';
export interface OnlineState {
  status: OnlineStatus;
  roomCode: string | null;
  match: MatchInfo | null;
  game: GameState | null;
  seq: number;
  /** Date.now() value at which the current clock runs out. */
  deadline: number;
  opponentOnline: boolean;
  audit: { log: AuditLog; check: AuditResult } | null;
  error: ErrorCode | null;
}
const FRESH: OnlineState = { status: 'idle', roomCode: null, match: null, game: null, seq: 0, deadline: 0, opponentOnline: true, audit: null, error: null };
type Intent = { t: 'queue'; variant: Variant; cube: boolean } | { t: 'create'; variant: Variant; opts: Partial<GameOptions> } | { t: 'join'; code: string };

/** Kept by the app so a match survives a page reload or an app restart. */
export interface Ticket { token: string; matchId: string; seed: string; commitment: string }

export class OnlineClient {
  /** Called with the seat to remember when a match starts, and with null when it ends. */
  onTicket: (t: Ticket | null) => void = () => {};
  private ticket: Ticket | null = null;
  state: OnlineState = FRESH;
  onChange: (s: OnlineState, ev: MatchEvent | null) => void = () => {};
  private tr: Transport | null = null;
  private token: string | undefined;
  private mySeed: string | null = null;
  private intent: Intent | null = null;
  private tries = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private connector: Connector;
  private name: string;
  private maxTries: number;
  constructor(connector: Connector, name: string, maxTries = 6) { this.connector = connector; this.name = name; this.maxTries = maxTries; }

  private set(p: Partial<OnlineState>, ev: MatchEvent | null = null) { this.state = { ...this.state, ...p }; this.onChange(this.state, ev); }

  /** Connects if necessary, then asks for a game. */
  find(i: Intent) {
    this.intent = i;
    if (this.tr && this.state.status !== 'connecting' && this.state.status !== 'reconnecting') { this.set({ ...FRESH, status: 'lobby' }); this.tr.send(i); }
    else if (!this.tr) { this.set({ ...FRESH, status: 'connecting' }); this.open(); }
  }
  /** Go back to a match that was running before a restart. */
  resume(t: Ticket) { this.ticket = t; this.token = t.token; this.intent = null; this.set({ ...FRESH, status: 'connecting' }); this.open(); }
  cancel() { this.intent = null; this.tr?.send({ t: 'leave' }); this.set({ ...FRESH, status: this.tr ? 'lobby' : 'idle' }); }
  close() { clearTimeout(this.timer); this.intent = null; const t = this.tr; this.tr = null; t?.close(); this.set({ ...FRESH }); }

  private open() {
    const tr: Transport = this.connector({
      open: () => tr.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.name, token: this.token }),
      message: (m) => { if (this.tr === tr) this.receive(m); },
      close: () => {
        if (this.tr !== tr) return;
        this.tr = null;
        const inMatch = this.state.status === 'playing' || this.state.status === 'seeding' || this.state.status === 'reconnecting';
        if (this.state.status === 'over') return;
        if (++this.tries > this.maxTries) { this.set({ status: 'failed' }); return; }
        this.set({ status: inMatch ? 'reconnecting' : 'connecting' });
        this.timer = setTimeout(() => this.open(), Math.min(8000, 400 * 2 ** this.tries));
      },
    });
    this.tr = tr;
  }

  private receive(m: ServerMessage) {
    switch (m.t) {
      case 'welcome': {
        this.token = m.token;
        this.tries = 0;
        const lost = this.state.status === 'reconnecting'; // a live match is re-sent right after this
        this.set({ status: lost ? 'reconnecting' : 'lobby' });
        if (this.intent && !lost) this.tr?.send(this.intent);
        break;
      }
      case 'queued': this.set({ status: 'queued' }); break;
      case 'room': this.set({ status: 'hosting', roomCode: m.code }); break;
      case 'left': break;
      case 'match':
        this.intent = null;
        if (m.resumed && this.state.match?.matchId === m.info.matchId) { this.set({ status: 'playing', opponentOnline: true }); break; }
        if (m.resumed && this.ticket?.matchId === m.info.matchId) {
          this.mySeed = this.ticket.seed;
          // Trust the commitment seen before the restart, not whatever is claimed now.
          this.set({ ...FRESH, status: 'seeding', match: { ...m.info, commitment: this.ticket.commitment } });
          break;
        }
        this.mySeed = makeSeed(); // drawn only after the server has committed
        this.set({ ...FRESH, status: 'seeding', match: m.info });
        this.ticket = { token: this.token!, matchId: m.info.matchId, seed: this.mySeed, commitment: m.info.commitment };
        this.onTicket(this.ticket);
        this.tr?.send({ t: 'seed', matchId: m.info.matchId, seed: this.mySeed });
        break;
      case 'event':
        if (m.seq <= this.state.seq) break;
        if (m.ev.kind === 'over') { this.ticket = null; this.onTicket(null); }
        this.set({ status: m.ev.kind === 'over' ? 'over' : 'playing', game: m.game, seq: m.seq, deadline: Date.now() + m.msLeft }, m.ev);
        break;
      case 'sync': this.set({ status: 'playing', game: m.game, seq: m.seq, deadline: Date.now() + m.msLeft }); break;
      case 'presence': this.set({ opponentOnline: m.online }); break;
      case 'audit': {
        const mt = this.state.match;
        if (mt) this.set({ audit: { log: m.log, check: verifyAudit(m.log, { player: mt.you, seed: this.mySeed! }, mt.commitment) } });
        break;
      }
      case 'cancelled': this.ticket = null; this.onTicket(null); this.set({ ...FRESH, status: 'lobby' }); break;
      case 'error': this.set({ error: m.code, ...(m.code === 'no_room' ? { status: 'lobby' as const } : {}) }); break;
    }
  }
  private inMatch<T extends object>(m: T) { return { ...m, matchId: this.state.match!.matchId, seq: this.state.seq }; }
  roll() { this.tr?.send(this.inMatch({ t: 'roll' as const })); }
  turn(steps: WireStep[]) { this.tr?.send(this.inMatch({ t: 'turn' as const, steps: steps.map((s) => ({ from: s.from, die: s.die })) })); }
  double() { this.tr?.send(this.inMatch({ t: 'double' as const })); }
  answer(take: boolean) { this.tr?.send(this.inMatch({ t: 'answer' as const, take })); }
  resign() { if (this.state.match) this.tr?.send({ t: 'resign', matchId: this.state.match.matchId }); }
}
