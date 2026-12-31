/** Empirical dice statistics. */
export interface Tally { faces: number[]; doubles: number; rolls: number }
export const emptyTally = (): Tally => ({ faces: [0, 0, 0, 0, 0, 0], doubles: 0, rolls: 0 });

export function addRoll(t: Tally, d: readonly [number, number]): Tally {
  const faces = t.faces.slice();
  faces[d[0] - 1]++;
  faces[d[1] - 1]++;
  return { faces, doubles: t.doubles + (d[0] === d[1] ? 1 : 0), rolls: t.rolls + 1 };
}
export const mergeTally = (a: Tally, b: Tally): Tally => ({
  faces: a.faces.map((x, i) => x + b.faces[i]), doubles: a.doubles + b.doubles, rolls: a.rolls + b.rolls,
});

export function chiSquare(faces: number[]): number {
  const n = faces.reduce((a, b) => a + b, 0);
  if (!n) return 0;
  const e = n / 6;
  return faces.reduce((s, o) => s + (o - e) ** 2 / e, 0);
}
/** P(X >= x) for chi-square with 5 degrees of freedom (closed form for odd df). */
export function chiSquareP(x: number): number {
  if (x <= 0) return 1;
  const r = Math.sqrt(x);
  return Math.min(1, erfc(r / Math.SQRT2) + Math.sqrt(2 / Math.PI) * Math.exp(-x / 2) * (r + r ** 3 / 3));
}
function erfc(x: number): number {
  const t = 1 / (1 + x / 2);
  const c = [-1.26551223, 1.00002368, 0.37409196, 0.09678418, -0.18628806, 0.27886807, -1.13520398, 1.48851587, -0.82215223, 0.17087277];
  let s = 0;
  for (let i = 9; i >= 0; i--) s = s * t + c[i];
  return t * Math.exp(-x * x + s);
}
export type Verdict = 'few' | 'normal' | 'unusual' | 'extreme';
/** Below 5 expected per face the test means nothing, so say so instead of guessing. */
export function verdict(t: Tally): { chi2: number; p: number; verdict: Verdict } {
  const chi2 = chiSquare(t.faces);
  const p = chiSquareP(chi2);
  return { chi2, p, verdict: t.rolls < 15 ? 'few' : p < 0.001 ? 'extreme' : p < 0.05 ? 'unusual' : 'normal' };
}
