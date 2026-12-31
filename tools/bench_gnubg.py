"""Scores every candidate with GNU Backgammon (2-ply), as an outside referee. Development only; nothing from it ships.
  pip install gnubg;  python3 tools/bench_gnubg.py in.json out.json
"""
import json, os, sys
if os.environ.get('GNUBG_PATH'): sys.path.insert(0, os.environ['GNUBG_PATH'])
import gnubg
ctx = {p: gnubg.evalcontext(0, p, 1, 1, 0.0) for p in (0, 2)}
def score(me, opp, ply):
    if me[0] == 15: return 1.0 if opp[0] else 2.0
    # opponent is on roll after my move
    w, wg, _, lg, _, _ = gnubg.evaluate((tuple(me[1:26]), tuple(opp[1:26])), gnubg.cubeinfo(1, 0, 0, 0, (0, 0), 0), ctx[ply])
    return -(2 * w - 1 + wg - lg)
data = json.load(open(sys.argv[1]))
for d in data:
    s = [score(m, o, 0) for m, o in d['plays']]
    top = sorted(range(len(s)), key=lambda i: -s[i])
    for i in top[:12]: s[i] = score(*d['plays'][i], 2)
    best = max(s[i] for i in top[:12])
    d['loss'] = [max(0, best - x) for x in s]
json.dump(data, open(sys.argv[2], 'w'))
