// Fast TD(0) self-play trainer for all three variants. Same rules and inputs as the TypeScript engine
// (tools/check_trainer.ts proves it).
//   g++ -O3 -march=native -ffast-math -pthread tools/train.cpp -o /tmp/train
//   /tmp/train train <standard|tapa|gulbara> <minutes> <threads> <out.f32> [start.f32]
//   /tmp/train dump  <variant> <in.f32>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>
using namespace std;
enum { STD, TAPA, GUL };
static int V;
constexpr int H = 64, SIDE = 128, IN = SIDE * 2 + 2, OUT = 3, NW = IN * H + (H + 1) * OUT;
struct Pos { int8_t n[2][26]; int32_t pin[2]; };
static inline int mir(int i) { return V == GUL ? (i > 12 ? i - 12 : i + 12) : 25 - i; }
struct Rng { uint64_t s; uint64_t next() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return s; } int die() { return 1 + (next() >> 20) % 6; } double u() { return (next() >> 11) * 0x1p-53; } };
static uint64_t Z[2][26], ZP[2][26];
static uint64_t hashp(const Pos& p) { uint64_t h = 0; for (int q = 0; q < 2; q++) for (int i = 0; i < 26; i++) { h += Z[q][i] * (uint64_t)p.n[q][i]; if (p.pin[q] >> i & 1) h += ZP[q][i]; } return h; }

static bool canStep(const Pos& P, int p, int f, int d) {
  const int8_t* a = P.n[p];
  if (!a[f] || (a[25] && f != 25) || (P.pin[p] >> f & 1)) return false;
  int to = f - d;
  if (to >= 1) {
    int o = P.n[1 - p][mir(to)];
    if (!o) return true;
    if (V == GUL || o >= 2) return false;
    return !(P.pin[p] >> to & 1);
  }
  int s = 0; for (int i = 0; i <= 6; i++) s += a[i];
  if (s != 15) return false;
  if (!to) return true;
  for (int i = f + 1; i <= 6; i++) if (a[i]) return false;
  return true;
}
static void step(Pos& P, int p, int f, int d) {
  int8_t *a = P.n[p], *o = P.n[1 - p];
  int to = max(0, f - d);
  if (--a[f] == 0 && V == TAPA) P.pin[1 - p] &= ~(1 << mir(f));
  a[to]++;
  if (to > 0 && V != GUL) { int m = mir(to); if (o[m] == 1) { if (V == STD) { o[m] = 0; o[25]++; } else P.pin[1 - p] |= 1 << m; } }
}
typedef vector<Pos> Lv;
static int runSeq(Lv& lv, int p, const int* dice, int nd) {
  static thread_local Lv nx; static thread_local vector<uint64_t> seen;
  int depth = 0;
  for (int k = 0; k < nd; k++) {
    nx.clear(); seen.clear();
    for (auto& q : lv) for (int f = q.n[p][25] ? 25 : 24; f >= 1; f--) if (canStep(q, p, f, dice[k])) {
      Pos r = q; step(r, p, f, dice[k]); uint64_t h = hashp(r);
      if (find(seen.begin(), seen.end(), h) != seen.end()) continue;
      seen.push_back(h); nx.push_back(r);
    }
    if (nx.empty()) break;
    lv.swap(nx); depth++;
  }
  return depth;
}
static int plays(const Pos& P, int p, const int* d, int nd, Lv& out) {
  out.assign(1, P);
  if (nd != 2 || d[0] == d[1]) return runSeq(out, p, d, nd);
  int hi = max(d[0], d[1]), lo = min(d[0], d[1]); int A[2] = {hi, lo}, B[2] = {lo, hi};
  static thread_local Lv b; b.assign(1, P);
  int da = runSeq(out, p, A, 2), db = runSeq(b, p, B, 2);
  if (da == 2 || db == 2) {
    if (da != 2) { out = b; return 2; }
    if (db == 2) { size_t n = out.size(); vector<uint64_t> s; for (auto& x : out) s.push_back(hashp(x)); for (auto& x : b) { uint64_t h = hashp(x); if (find(s.begin(), s.begin() + n, h) == s.begin() + n) out.push_back(x); } }
    return 2;
  }
  if (da == 1) return 1;
  out = b; return db;
}

// ---- inputs ----
static void shots(const Pos& P, int me, float& prob, float& cost) { // chance that the other side, on roll, hits or traps one of my blots
  prob = cost = 0;
  if (V == GUL) return;
  const int8_t *a = P.n[me], *b = P.n[1 - me];
  int blot[26] = {0}; bool open[26]; int nb = 0; // indexed by the attacker's own point
  for (int e = 1; e <= 24; e++) {
    int o = 25 - e; bool myPinned = P.pin[me] >> o & 1, theirPinned = P.pin[1 - me] >> e & 1;
    open[e] = a[o] < 2 && !(a[o] == 1 && theirPinned);
    if (a[o] == 1 && !myPinned && !theirPinned) { blot[e] = V == STD ? 25 - o : o; nb++; }
  }
  if (!nb) return;
  int src[16], ns = 0; for (int f = 24; f >= 1; f--) if (b[f] && !(P.pin[1 - me] >> f & 1)) src[ns++] = f;
  int bar = b[25];
  for (int x = 1; x <= 6; x++) for (int y = x; y <= 6; y++) {
    int best = 0;
    auto at = [&](int e) { if (e >= 1 && blot[e] > best) best = blot[e]; };
    if (x != y) {
      if (bar) {
        at(25 - x); at(25 - y);
        if (bar == 1) { bool ox = open[25 - x], oy = open[25 - y]; if (ox || oy) at(25 - x - y); for (int k = 0; k < ns; k++) { if (ox) at(src[k] - y); if (oy) at(src[k] - x); } }
      } else for (int k = 0; k < ns; k++) { int f = src[k]; at(f - x); at(f - y); if ((f - x >= 1 && open[f - x]) || (f - y >= 1 && open[f - y])) at(f - x - y); }
    } else {
      int m = 4;
      if (bar) { int f = 25; if (bar <= 4) for (int k = 0; k < 5 - bar; k++) { f -= x; at(f); if (f < 1 || !open[f]) break; } else at(25 - x); m = open[25 - x] ? 4 - bar : 0; }
      for (int k = 0; k < ns; k++) { int f = src[k]; for (int j = 0; j < m; j++) { f -= x; at(f); if (f < 1 || !open[f]) break; } }
    }
    if (best) { float w = (x == y ? 1 : 2) / 36.f; prob += w; cost += w * best / 24.f; }
  }
}
static bool contact(const Pos& P) {
  if (P.pin[0] || P.pin[1]) return true;
  for (int p = 0; p < 2; p++) { int hi = 25; while (hi > 0 && !P.n[p][hi]) hi--; if (hi == 25) return true; for (int i = 1; i < hi; i++) if (P.n[1 - p][mir(i)]) return true; }
  return false;
}
static int encode(const Pos& P, int q, const bool* early, int16_t* ix, float* v) {
  int k = 0; int need = V == GUL ? 1 : 2;
  auto add = [&](int i, float x) { ix[k] = i; v[k++] = x; };
  for (int s = 0; s < 2; s++) {
    int p = s ? 1 - q : q, base = s * SIDE; const int8_t *a = P.n[p], *b = P.n[1 - p]; int pips = 25 * a[25];
    for (int i = 1; i <= 24; i++) { int c = a[i]; if (!c) continue; pips += c * i; int j = base + (i - 1) * 4; add(j, 1); if (c > 1) add(j + 1, 1); if (c > 2) add(j + 2, 1); if (c > 3) add(j + 3, (c - 3) / 2.f); if (P.pin[p] >> i & 1) add(base + 95 + i, 1); }
    if (a[25]) add(base + 120, a[25] / 2.f);
    if (a[0]) add(base + 121, a[0] / 15.f);
    add(base + 122, pips / 200.f);
    if (early[p]) add(base + 123, 1);
    float pr, co; shots(P, p, pr, co);
    if (pr > 0) { add(base + 124, pr); add(base + 125, co); }
    int seen = b[25], run = 0, prime = 0, home = 0;
    for (int e = 24; e >= 1; e--) { int o = mir(e); if (a[o] >= need) { if (seen) { run++; prime = max(prime, run); } if (o <= 6) home++; } else run = 0; seen += b[e]; }
    if (prime) add(base + 126, prime / 6.f);
    if (home) add(base + 127, home / 6.f);
  }
  if (contact(P)) add(IN - 2, 1);
  add(IN - 1, 1);
  return k;
}
struct Net { float* w; float h[H + 1], out[OUT]; int16_t ix[192]; float v[192]; int k;
  void fwd(const Pos& P, int q, const bool* early) {
    k = encode(P, q, early, ix, v); float t[H] = {0};
    for (int j = 0; j < k; j++) { const float* r = w + ix[j] * H; float x = v[j]; for (int i = 0; i < H; i++) t[i] += x * r[i]; }
    for (int i = 0; i < H; i++) h[i] = 1 / (1 + expf(-t[i])); h[H] = 1;
    for (int m = 0; m < OUT; m++) { const float* r = w + IN * H + m * (H + 1); float s = 0; for (int i = 0; i <= H; i++) s += h[i] * r[i]; out[m] = 1 / (1 + expf(-s)); }
  }
  void eval(const Pos& P, int q, const bool* early, float* e) {
    if (P.n[q][0] == 15) { e[0] = 1; e[1] = P.n[1 - q][0] ? 0 : 1; e[2] = 0; return; }
    if (P.n[1 - q][0] == 15) { e[0] = 0; e[1] = 0; e[2] = P.n[q][0] ? 0 : 1; return; }
    fwd(P, q, early); e[0] = out[0]; e[1] = P.n[1 - q][0] ? 0 : out[1]; e[2] = P.n[q][0] ? 0 : out[2];
  }
  void learn(const Pos& P, int q, const bool* early, const float* tg, float lr) {
    fwd(P, q, early); float g[H] = {0};
    for (int m = 0; m < OUT; m++) { float d = (tg[m] - out[m]) * lr; float* r = w + IN * H + m * (H + 1); for (int i = 0; i < H; i++) g[i] += d * r[i]; for (int i = 0; i <= H; i++) r[i] += d * h[i]; }
    for (int i = 0; i < H; i++) g[i] *= h[i] * (1 - h[i]);
    for (int j = 0; j < k; j++) { float* r = w + ix[j] * H; float x = v[j]; for (int i = 0; i < H; i++) r[i] += x * g[i]; }
  }
};
static inline float eq(const float* e) { return 2 * e[0] - 1 + e[1] - e[2]; }
static Pos start() { Pos P; memset(&P, 0, sizeof P); for (int p = 0; p < 2; p++) if (V == STD) { P.n[p][24] = 2; P.n[p][13] = 5; P.n[p][8] = 3; P.n[p][6] = 5; } else P.n[p][24] = 15; return P; }
static Pos best(Net& N, const Pos& P, int me, int a, int b, int done, const bool* early, int beam) {
  Lv lv; float e[3];
  auto pick = [&](const Lv& l) { int bi = 0; float bs = -9; if (l.size() > 1) for (size_t i = 0; i < l.size(); i++) { N.eval(l[i], me, early, e); if (eq(e) > bs) bs = eq(e), bi = i; } return l[bi]; };
  if (a != b) { int d[2] = {a, b}; plays(P, me, d, 2, lv); return pick(lv); }
  bool chain = V == GUL && done >= 3; Lv cur(1, P);
  for (int n = a; n <= (chain ? 6 : a); n++) {
    int d[4] = {n, n, n, n}; Lv all, one; int mx = 0;
    for (auto& q : cur) { int k = plays(q, me, d, 4, one); if (k > mx) mx = k, all.clear(); if (k == mx) all.insert(all.end(), one.begin(), one.end()); }
    if (mx < 4 || n == 6 || !chain) return pick(all);
    vector<pair<float, int>> sc; for (size_t i = 0; i < all.size(); i++) { N.eval(all[i], me, early, e); sc.push_back({-eq(e), (int)i}); }
    sort(sc.begin(), sc.end()); cur.clear(); for (int i = 0; i < beam && i < (int)sc.size(); i++) cur.push_back(all[sc[i].second]);
  }
  return cur[0];
}
int main(int c, char** v) {
  string mode = v[1], vs = v[2]; V = vs == "standard" ? STD : vs == "tapa" ? TAPA : GUL;
  Rng z{0x9E3779B97F4A7C15ull}; for (int q = 0; q < 2; q++) for (int i = 0; i < 26; i++) { Z[q][i] = z.next(); ZP[q][i] = z.next(); }
  vector<float> w(NW); Rng r0{(uint64_t)time(0) * 2654435761u + 7}; for (auto& x : w) x = (r0.u() - .5) * .2;
  auto rd = [&](const char* f) { FILE* fp = fopen(f, "rb"); if (!fp || fread(w.data(), 4, NW, fp) != NW) { puts("bad weights"); exit(1); } fclose(fp); };
  if (mode == "dump") {
    rd(v[3]); Net N{w.data()}; Rng r{12345};
    for (int g = 0; g < 60; g++) { Pos P = start(); int me = g & 1, t[2] = {0, 0};
      for (int ply = 0; ply < 150 && P.n[0][0] < 15 && P.n[1][0] < 15; ply++) {
        int a = r.die(), b = r.die(); Lv lv; int d[4] = {a, b, a, a}; plays(P, me, d, a == b ? 4 : 2, lv); bool early[2] = {t[0] < 3, t[1] < 3}; double s = 0;
        if (ply % 5 == g % 5) { for (auto& x : lv) { float e[3]; N.eval(x, me, early, e); s += eq(e); }
          printf("%d %d %d %d %d %d %d", me, a, b, t[0], t[1], P.pin[0], P.pin[1]); for (int q = 0; q < 2; q++) for (int i = 0; i < 26; i++) printf(" %d", P.n[q][i]); printf(" %zu %.5f\n", lv.size(), s); }
        P = lv[r.next() % lv.size()]; t[me]++; me ^= 1; } }
    return 0;
  }
  double minutes = atof(v[3]); int th = atoi(v[4]); string out = v[5]; if (c > 6) rd(v[6]);
  double lr0 = c > 6 ? .03 : .1;
  auto t0 = chrono::steady_clock::now(); auto el = [&] { return chrono::duration<double>(chrono::steady_clock::now() - t0).count() / 60 / minutes; };
  atomic<long> games{0}; vector<thread> T;
  for (int id = 0; id < th; id++) T.emplace_back([&, id] {
    Net N{w.data()}; Rng r{(uint64_t)time(0) * 1000003 + id * 7919 + 1};
    while (true) { double f = el(); if (f >= 1) break; float lr = lr0 * (f < .4 ? 1 : f < .65 ? .3 : f < .85 ? .1 : .03);
      Pos P = start(), prev; bool pe[2]; bool has = false; int me = r.next() >> 30 & 1, t[2] = {0, 0};
      for (int ply = 0; ply < 700; ply++) { int a = r.die(), b = r.die(); if (!ply && V == STD) while (a == b) b = r.die();
        bool early[2] = {t[0] + (me == 0) < 3, t[1] + (me == 1) < 3}; Pos Q = best(N, P, me, a, b, t[me], early, 3); float e[3], g[3]; N.eval(Q, me, early, e);
        if (has) { g[0] = 1 - e[0]; g[1] = e[2]; g[2] = e[1]; N.learn(prev, 1 - me, pe, g, lr); }
        if (Q.n[me][0] == 15) break; prev = Q; pe[0] = early[0]; pe[1] = early[1]; has = true; P = Q; t[me]++; me ^= 1; }
      games++; } });
  auto save = [&] { FILE* fp = fopen(out.c_str(), "wb"); fwrite(w.data(), 4, NW, fp); fclose(fp); };
  thread mon([&] { while (el() < 1) { this_thread::sleep_for(chrono::seconds(20)); save(); fprintf(stderr, "%s %ld games %.0f%%\n", vs.c_str(), games.load(), el() * 100); } });
  for (auto& x : T) x.join(); mon.join(); save(); fprintf(stderr, "%s done %ld\n", vs.c_str(), games.load());
}
