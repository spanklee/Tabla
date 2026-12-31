import type { Dice } from './game.ts';

/** Supplies raw uniform bytes. */
export type ByteSource = (n: number) => Uint8Array;

export const cryptoBytes: ByteSource = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

/**
 * Maps a byte to a die without modulo bias. 256 is not divisible by 6, so `byte % 6`
 * would favour 1..4. Bytes 252..255 are thrown away, leaving 42 bytes per face.
 */
export function byteToDie(b: number): number | null {
  return b < 252 ? (b % 6) + 1 : null;
}

export function rollDie(src: ByteSource = cryptoBytes): number {
  for (;;) {
    for (const b of src(8)) {
      const d = byteToDie(b);
      if (d !== null) return d;
    }
  }
}

/**
 * The only dice function used on the device. It takes no player, score, streak, level or
 * purchase argument on purpose: there is nothing here that a roll could be adjusted by.
 */
export const rollDice = (src: ByteSource = cryptoBytes): Dice => [rollDie(src), rollDie(src)];
