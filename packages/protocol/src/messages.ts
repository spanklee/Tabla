import type { AuditLog, Dice, GameOptions, GameState, Player, Result, Variant } from '@tabla/backgammon';

export const PROTOCOL_VERSION = 1;
export interface WireStep { from: number; die: number }

export type ClientMessage =
  | { t: 'hello'; v: number; name: string; token?: string }
  | { t: 'queue'; variant: Variant; cube: boolean }
  | { t: 'leave' } // queue or private room
  | { t: 'create'; variant: Variant; opts: Partial<GameOptions> }
  | { t: 'join'; code: string }
  | { t: 'seed'; matchId: string; seed: string }
  /** `seq` is the last state the player saw; a stale one is refused, so repeats are harmless. */
  | { t: 'roll'; matchId: string; seq: number }
  | { t: 'turn'; matchId: string; seq: number; steps: WireStep[] }
  | { t: 'double'; matchId: string; seq: number }
  | { t: 'answer'; matchId: string; seq: number; take: boolean }
  | { t: 'resign'; matchId: string }
  | { t: 'ping' };

export type MatchEvent =
  | { kind: 'start' }
  | { kind: 'opening'; rollId: number; dice: Dice }
  | { kind: 'rolled'; rollId: number; dice: Dice; player: Player }
  | { kind: 'turn'; player: Player; steps: WireStep[]; auto: boolean }
  | { kind: 'double'; player: Player }
  | { kind: 'answer'; player: Player; take: boolean }
  | { kind: 'over'; result: Result };

export interface MatchInfo { matchId: string; you: Player; variant: Variant; opts: GameOptions; opponent: string; commitment: string }

export type ErrorCode = 'bad_message' | 'version' | 'stale' | 'not_your_turn' | 'illegal' | 'no_room' | 'busy' | 'no_match' | 'rate';

export type ServerMessage =
  | { t: 'welcome'; token: string; name: string }
  | { t: 'queued' }
  | { t: 'room'; code: string }
  | { t: 'left' }
  | { t: 'match'; info: MatchInfo; resumed: boolean }
  /** Every change carries the full public state, so a client can always recover from it alone. */
  | { t: 'event'; matchId: string; seq: number; ev: MatchEvent; game: GameState; msLeft: number }
  | { t: 'sync'; matchId: string; seq: number; game: GameState; msLeft: number }
  | { t: 'presence'; matchId: string; online: boolean; graceMs: number }
  | { t: 'audit'; matchId: string; log: AuditLog }
  | { t: 'cancelled'; matchId: string }
  | { t: 'error'; code: ErrorCode; message: string }
  | { t: 'pong' };

const VARS = ['standard', 'tapa', 'gulbara'];
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const int = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;

/** Accepts only well-formed messages and copies only known fields. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (!isObj(raw)) return null;
  const m = raw;
  const inMatch = str(m.matchId, 64) && int(m.seq, 0, 1e9);
  switch (m.t) {
    case 'hello':
      if (!int(m.v, 0, 999) || typeof m.name !== 'string' || (m.token !== undefined && !str(m.token, 128))) return null;
      return { t: 'hello', v: m.v as number, name: m.name.replace(/[\p{C}<>]/gu, '').trim().slice(0, 20), token: m.token as string | undefined };
    case 'queue': return VARS.includes(m.variant as string) && typeof m.cube === 'boolean' ? { t: 'queue', variant: m.variant as Variant, cube: m.cube } : null;
    case 'create': {
      if (!VARS.includes(m.variant as string) || !isObj(m.opts)) return null;
      const o = m.opts;
      return { t: 'create', variant: m.variant as Variant, opts: { cube: o.cube === true, mother: o.mother === true, triple: o.triple === true } };
    }
    case 'join': return str(m.code, 8) ? { t: 'join', code: m.code.toUpperCase() } : null;
    case 'seed': return str(m.matchId, 64) && typeof m.seed === 'string' && /^[0-9a-f]{64}$/.test(m.seed) ? { t: 'seed', matchId: m.matchId as string, seed: m.seed } : null;
    case 'roll': case 'double': return inMatch ? { t: m.t, matchId: m.matchId as string, seq: m.seq as number } : null;
    case 'answer': return inMatch && typeof m.take === 'boolean' ? { t: 'answer', matchId: m.matchId as string, seq: m.seq as number, take: m.take } : null;
    case 'turn': {
      if (!inMatch || !Array.isArray(m.steps) || m.steps.length > 24) return null;
      const steps: WireStep[] = [];
      for (const s of m.steps) {
        if (!isObj(s) || !int(s.from, 1, 25) || !int(s.die, 1, 6)) return null;
        steps.push({ from: s.from, die: s.die });
      }
      return { t: 'turn', matchId: m.matchId as string, seq: m.seq as number, steps };
    }
    case 'resign': return str(m.matchId, 64) ? { t: 'resign', matchId: m.matchId as string } : null;
    case 'leave': case 'ping': return { t: m.t };
    default: return null;
  }
}
