import { byteToDie, cryptoBytes } from './rng.ts';
import { fromHex, hmacSha256, sha256, toHex } from './hash.ts';
import type { Dice } from './game.ts';

/**
 * Commit-reveal dice for online matches.
 *  1. Server draws a secret 256-bit serverSeed and publishes commitment = SHA-256(serverSeed).
 *  2. Only then does each client send its own random clientSeed.
 *  3. roll #n = HMAC-SHA256(serverSeed, "matchId:seedA:seedB:n:block") -> bytes -> rejection sampling.
 *  4. After the match serverSeed is revealed and anyone can recompute every roll.
 * The server cannot pick dice after seeing the seeds, and clients cannot predict or steer them.
 */
export interface SeedSet { matchId: string; clientSeeds: [string, string] }
export interface RollRecord { id: number; dice: Dice; player: 0 | 1 | null }
export interface AuditLog extends SeedSet { commitment: string; serverSeed: string; rolls: RollRecord[] }

export const makeSeed = (): string => toHex(cryptoBytes(32));
export const commitmentOf = (serverSeed: string): string => toHex(sha256(fromHex(serverSeed)));

export function provableRoll(serverSeed: string, s: SeedSet, id: number): Dice {
  const key = fromHex(serverSeed);
  const out: number[] = [];
  for (let block = 0; ; block++) {
    for (const b of hmacSha256(key, `${s.matchId}:${s.clientSeeds[0]}:${s.clientSeeds[1]}:${id}:${block}`)) {
      const d = byteToDie(b);
      if (d !== null) out.push(d);
      if (out.length === 2) return out as Dice;
    }
  }
}

export interface AuditResult { ok: boolean; commitmentOk: boolean; badRolls: number[] }
export function verifyAudit(a: AuditLog, mySeed?: { player: 0 | 1; seed: string }, seenCommitment?: string): AuditResult {
  let commitmentOk = false;
  try { commitmentOk = commitmentOf(a.serverSeed) === a.commitment; } catch { /* malformed seed */ }
  if (seenCommitment !== undefined && seenCommitment !== a.commitment) commitmentOk = false;
  if (mySeed && a.clientSeeds[mySeed.player] !== mySeed.seed) commitmentOk = false;
  const badRolls: number[] = [];
  if (commitmentOk) {
    a.rolls.forEach((r, i) => {
      const d = provableRoll(a.serverSeed, a, r.id);
      if (r.id !== i || d[0] !== r.dice[0] || d[1] !== r.dice[1]) badRolls.push(r.id);
    });
  }
  return { ok: commitmentOk && !badRolls.length, commitmentOk, badRolls };
}
