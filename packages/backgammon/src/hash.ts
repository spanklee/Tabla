/** Small synchronous SHA-256 / HMAC so that audit checks run the same in browsers, WebViews and Node. */
const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  let n = 2, c = 0;
  const frac = (x: number) => ((x - Math.floor(x)) * 4294967296) >>> 0;
  while (c < 64) {
    let prime = true;
    for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
    if (prime) { if (c < 8) H0[c] = frac(Math.sqrt(n)); K[c++] = frac(Math.cbrt(n)); }
    n++;
  }
}
const enc = new TextEncoder();
const bytes = (x: string | Uint8Array) => (typeof x === 'string' ? enc.encode(x) : x);

export function sha256(input: string | Uint8Array): Uint8Array {
  const m = bytes(input);
  const len = ((m.length + 8) >> 6) * 64 + 64;
  const b = new Uint8Array(len);
  b.set(m);
  b[m.length] = 0x80;
  const dv = new DataView(b.buffer);
  dv.setUint32(len - 8, Math.floor(m.length / 0x20000000));
  dv.setUint32(len - 4, (m.length << 3) >>> 0);
  const h = H0.slice();
  const w = new Uint32Array(64);
  const rr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (rr(x, 7) ^ rr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rr(y, 17) ^ rr(y, 19) ^ (y >>> 10));
    }
    let [A, B, C, D, E, F, G, H] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (H + (rr(E, 6) ^ rr(E, 11) ^ rr(E, 25)) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0;
      const t2 = ((rr(A, 2) ^ rr(A, 13) ^ rr(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0;
      H = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0;
    }
    h[0] += A; h[1] += B; h[2] += C; h[3] += D; h[4] += E; h[5] += F; h[6] += G; h[7] += H;
  }
  const out = new Uint8Array(32);
  const od = new DataView(out.buffer);
  h.forEach((x, i) => od.setUint32(i * 4, x));
  return out;
}

export function hmacSha256(key: string | Uint8Array, msg: string | Uint8Array): Uint8Array {
  let k = bytes(key);
  if (k.length > 64) k = sha256(k);
  const m = bytes(msg);
  const inner = new Uint8Array(64 + m.length).fill(0x36, 0, 64);
  const outer = new Uint8Array(96).fill(0x5c, 0, 64);
  for (let i = 0; i < k.length; i++) { inner[i] ^= k[i]; outer[i] ^= k[i]; }
  inner.set(m, 64);
  outer.set(sha256(inner), 64);
  return sha256(outer);
}
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export function fromHex(s: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(s)) throw new Error('bad hex');
  return Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
}
