"""Builds the four skins from the concept pictures in art-src/skins.

  python3 tools/build_skins.py        (Pillow, NumPy, SciPy, opencv-python-headless)
Writes apps/web/public/assets/skins/<id>/  board-bg.png frame.png checker-*.png dice-*.png preview.png
       apps/web/public/assets/skins/skins.json and its built-in copy src/skins/fallback.json
The concepts have checkers and dice painted on the board. Every point is rebuilt from a clean
neighbour of the same colour; dice are covered with nearby texture. Checkers and dice are shaded
here from a height map, so they stay sharp on dense screens.
"""
import json
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'apps/web/public/assets/skins'
CFG = json.loads((ROOT / 'tools/skins.src.json').read_text())
smooth = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
E3 = lambda m: m[..., None]
rgb = lambda s: np.array([int(s[i:i + 2], 16) / 255 for i in (1, 3, 5)])

# ------------------------------------------------------------- boards
def feather(h, w, l, r, t, b):
    y, x = np.mgrid[0:h, 0:w] + .5
    m = np.ones((h, w))
    for v, d in ((x, l), (w - x, r), (y, t), (h - y, b)):
        if d: m = np.minimum(m, np.clip(v / d, 0, 1))
    return m
def clean_board(name, s):
    im = np.asarray(Image.open(ROOT / f'art-src/skins/{name}.jpg').convert('RGB')).astype(np.float32)
    org = im.copy(); pw = s['pw']; cols = {'L': s['L'], 'R': s['R']}
    for side, row, j, k in s['points']:                       # rebuild point j from clean point k of the same side
        cx, sx = cols[side] + j * pw, cols[side] + k * pw
        y0, y1 = (s['top'][0] - s.get('over', 5), s['top'][1] + 12) if row == 't' else (s['bottom'][1] - 12, s['bottom'][0] + s.get('over', 5))
        hw = pw / 2 + 1; w = int(round(2 * hw)); x0, u0 = int(round(cx - hw)), int(round(sx - hw))
        y0, y1 = int(y0), int(y1)
        src = org[y0:y1, u0:u0 + w]
        if (j - k) % 4: src = src[:, ::-1]                    # mirrored, so copies do not look like twins
        m = feather(y1 - y0, w, 3, 3, 0 if row == 't' else 12, 12 if row == 't' else 0)
        im[y0:y1, x0:x0 + w] = im[y0:y1, x0:x0 + w] * (1 - E3(m)) + src * E3(m)
    for x, y, w, h, u, v, flip in s['patches']:               # cover dice with texture from (u, v)
        src = im[v:v + h, u:u + w].copy()
        if flip: src = src[:, ::-1]
        ring = lambda a: np.concatenate([a[:4].reshape(-1, 3), a[-4:].reshape(-1, 3), a[:, :4].reshape(-1, 3), a[:, -4:].reshape(-1, 3)]).mean(0)
        if flip < 2: src = src + (ring(im[y:y + h, x:x + w]) - ring(src)).mean()   # 2 = exact mirror of the other side
        m = E3(nd.gaussian_filter(feather(h, w, 9, 9, 9, 9), 2))
        im[y:y + h, x:x + w] = im[y:y + h, x:x + w] * (1 - m) + src * m
    # Shadows of the removed checkers and dice: lift the cloth to its own smooth brightness, keep the texture.
    H, W = im.shape[:2]; tri = Image.new('L', (W, H)); d = ImageDraw.Draw(tri)
    for c0 in (s['L'], s['R']):
        for j in range(6):
            for b, t in (s['top'], s['bottom']): c = c0 + j * pw; d.polygon([(c - pw / 2 - 2, b), (c, t + (6 if t > b else -6)), (c + pw / 2 + 2, b)], fill=255)
    tri = np.asarray(tri) > 0; g = s.get('grow', 0)
    if g: tri = nd.binary_dilation(tri, iterations=g)
    yy, xx = np.mgrid[0:H, 0:W]
    for x0, y0, x1, y1 in s['fields']:
        cloth = ~tri[y0:y1, x0:x1]; a = im[y0:y1, x0:x1]; h, w = cloth.shape; yy, xx = np.mgrid[0:h, 0:w]; k = 5
        nb = nd.gaussian_filter(cloth.astype(np.float32), k); low = np.dstack([nd.gaussian_filter(a[..., i] * cloth, k) for i in range(3)]) / E3(np.maximum(nb, 1e-3))
        if s.get('flat'):
            u, v = xx / w - .5, yy / h - .5; T = np.dstack([np.ones_like(u), u, v, u * u, v * v, u * v]); q = cloth & (np.minimum(np.minimum(xx, w - xx), np.minimum(yy, h - yy)) > 14)
            lum = low.sum(2); q &= lum > np.percentile(lum[q], 45); fit = np.dstack([T @ np.linalg.lstsq(T[q], low[q][:, i], rcond=None)[0] for i in range(3)]); new = a + (fit - low)
            det = a - low; big = E3(np.abs(det).max(2) > s['flat']); new = np.where(big, fit, new)
        else:
            lum = low.mean(2); ref = nd.gaussian_filter(lum, 45); new = a * E3(np.clip(.93 * ref / np.maximum(lum, 1), 1, 2.4))
        m = nd.gaussian_filter(cloth.astype(np.float32), .8) * cloth * smooth(np.minimum(np.minimum(xx, w - xx), np.minimum(yy, h - yy)), 3, 20)
        if not s.get('flat'): m = m * smooth(yy, s['top'][1] - y0 - 14, s['top'][1] - y0 + 6) * smooth(-yy, -(s['bottom'][1] - y0 + 14), -(s['bottom'][1] - y0 - 6))
        im[y0:y1, x0:x1] = a * (1 - E3(m)) + new * E3(m)
    return np.clip(im, 0, 255)
def outline(im, s):
    x, y, w, h = s['crop']
    if s['edge'] == 'round':
        m = Image.new('L', (w * 4, h * 4)); ImageDraw.Draw(m).rounded_rectangle([0, 0, w * 4 - 1, h * 4 - 1], s['r'] * 4, fill=255)
        return np.asarray(m.resize((w, h), Image.LANCZOS)) / 255
    if s['edge'] == 'chamfer':
        c = s['r']; m = Image.new('L', (w * 4, h * 4)); ImageDraw.Draw(m).polygon([(a * 4, b * 4) for a, b in ((c, 0), (w - c, 0), (w, c), (w, h - c), (w - c, h), (c, h), (0, h - c), (0, c))], fill=255)
        return np.asarray(m.resize((w, h), Image.LANCZOS)) / 255
    p = 14; big = im[y - p:y + h + p, x - p:x + w + p].astype(np.uint8)[..., ::-1].copy()
    g = np.full(big.shape[:2], cv2.GC_PR_BGD, np.uint8); i = s['inner']
    g[:4] = g[-4:] = 0; g[:, :4] = g[:, -4:] = 0
    g[p:-p, p:-p] = cv2.GC_PR_FGD; g[p + i:-p - i, p + i:-p - i] = cv2.GC_FGD
    cv2.grabCut(big, g, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK)
    m = nd.binary_fill_holes(nd.binary_opening(nd.binary_closing(np.isin(g, (1, 3)), iterations=3), iterations=2))
    l, n = nd.label(m); m = l == 1 + np.argmax(nd.sum(m, l, range(1, n + 1))); b = p + s['body']; m[b:-b, b:-b] = True
    return smooth(nd.gaussian_filter(m.astype(np.float32), 1.2), .35, .75)[p:-p, p:-p]

# ------------------------------------------------------------- shaded pieces
N = 384
Y, X = (np.mgrid[0:N, 0:N] + .5) / N * 2 - 1
R = np.hypot(X, Y)
def light(h, spec=.35, gloss=24, scale=1.0):
    """Diffuse and highlight for a height map lit from the upper left."""
    gy, gx = np.gradient(nd.gaussian_filter(h, 1.3)); k = N / 2 * scale
    n = np.dstack([-gx * k, -gy * k, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    l = np.array([-.42, -.62, .66]); l /= np.linalg.norm(l); d = np.clip(n @ l, 0, 1)
    hv = l + np.array([0, 0, 1]); hv /= np.linalg.norm(hv)
    return .38 + .92 * d, spec * np.clip(n @ hv, 0, 1) ** gloss
def noise(seed, sx, sy, oct=4):
    r = np.random.default_rng(seed); o = np.zeros((N, N)); a = 1
    for i in range(oct):
        g = r.standard_normal((int(sy * 2 ** i) + 4, int(sx * 2 ** i) + 4)); yy, xx = np.mgrid[0:N, 0:N] / N
        o += a * nd.map_coordinates(g, [yy * sy * 2 ** i + 1, xx * sx * 2 ** i + 1], order=3); a *= .5
    return o
bump = lambda r, c, w: np.exp(-((r - c) / w) ** 2)
def png(col, al, path, size):
    a = np.clip(np.dstack([col, al]), 0, 1); a[..., :3] *= a[..., 3:]
    c = [np.asarray(Image.fromarray(a[..., i].astype(np.float32)).resize((size, size), Image.LANCZOS)) for i in range(4)]
    al = np.clip(c[3], 0, 1); o = np.dstack([np.where(al > 1e-3, v / np.maximum(al, 1e-3), 0) for v in c[:3]] + [al])
    im = Image.fromarray((np.clip(o, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA'); im.save(path, optimize=True); return im
def strokes(lines, width):
    im = Image.new('L', (N, N)); d = ImageDraw.Draw(im); t = lambda p: ((p[0] + 1) * N / 2, (p[1] + 1) * N / 2)
    for ln in lines: d.line([t(p) for p in ln], fill=255, width=int(width * N / 2), joint='curve'); [d.ellipse([t(p)[0] - width * N / 4, t(p)[1] - width * N / 4, t(p)[0] + width * N / 4, t(p)[1] + width * N / 4], fill=255) for p in ln]
    return nd.gaussian_filter(np.asarray(im) / 255., .8)
GLYPH = {  # invented marks
    'ember-light': [[(0, -.4), (.33, 0), (0, .4), (-.33, 0), (0, -.4)], [(0, -.13), (.1, 0), (0, .13), (-.1, 0), (0, -.13)]],
    'ember-dark': [[(-.24, .34), (-.24, -.3), (0, -.04), (.24, -.3), (.24, .34)], [(0, .12), (0, .36)]],
    'neon-light': [[(0, -.34), (.3, .18), (-.3, .18), (0, -.34)], [(0, -.02), (0, .36)]],
    'neon-dark': [[(-.26, -.26), (.26, .26)], [(.26, -.26), (-.26, .26)], [(0, -.38), (.38, 0), (0, .38), (-.38, 0), (0, -.38)]],
}
def checker(style, dark, c):
    edge = np.clip((.985 - R) * N / 2 / 1.2, 0, 1); base = rgb(c['face'])
    dome = np.sqrt(np.clip(1 - np.clip((R - .86) / .14, 0, 1) ** 2, 0, 1)) * .1
    if style == 'wood':
        h = dome - .05 * smooth(.76 - R, 0, .06) + .045 * smooth(.6 - R, 0, .08) - .045 * smooth(.42 - R, 0, .06) + .04 * smooth(.27 - R, 0, .1)
        g = noise(5 + dark, 2, 14); d, s = light(h, .5 if dark else .38, 30)
        col = E3(d) * base * E3(1 + (.07 if dark else .008) * g) + E3(s)
        col *= E3(1 - .32 * (bump(R, .76, .02) + bump(R, .42, .02) + bump(R, .58, .014)))
    elif style == 'flat':
        h = dome * .8 - .05 * smooth(.66 - R, 0, .05) + .012 * smooth(.6 - R, 0, .2); d, s = light(h, .16, 14)
        col = E3(d) * base + E3(s); col = col * (1 - .5 * E3(bump(R, .665, .014))) + rgb(c['edge']) * E3(bump(R, .665, .012) * .55 + bump(R, .955, .018) * .5)
    elif style == 'ember':
        a = np.arctan2(Y, X); notch = smooth(np.abs(((a / (2 * np.pi) * 8) % 1) - .5), .455, .48) * (R > .74)
        rock = noise(9 + dark, 5, 5, 6); inner = smooth(.74 - R, 0, .03)
        h = dome + .03 * (1 - inner) * bump(R, .87, .09) - .05 * inner + .010 * rock * inner - .03 * notch + .004 * noise(3, 30, 30, 3); d, s = light(h, .5, 18)
        metal = rgb(c['edge']) * E3(1 + .1 * noise(4, 9, 9)); col = E3(d) * (metal * E3(1 - inner) + base * E3(1 + .22 * rock) * E3(inner)) + E3(s * (1 - .8 * inner))
        g = strokes(GLYPH['ember-dark' if dark else 'ember-light'], .085); glow = rgb(c['mark'])
        col = col * E3(1 - .5 * bump(R, .75, .02)) + glow * E3(nd.gaussian_filter(g, 16) * 1.0 + nd.gaussian_filter(g, 5) * .5) * E3(inner); col = col * E3(1 - g) + E3(g) * (glow * .55 + .45 * np.array([1, .95, .8]))
    else:
        glow = rgb(c['mark']); h = dome; d, s = light(h, .35, 20)
        col = E3(d) * base * E3(.75 + .5 * smooth(R, .2, 1)); g = np.maximum(strokes(GLYPH['neon-dark' if dark else 'neon-light'], .07), np.maximum(bump(R, .93, .035), .75 * bump(R, .66, .018)))
        col = col + glow * E3(nd.gaussian_filter(g, 14) * .8 + nd.gaussian_filter(g, 5) * .45) + E3(s) * .7; col = col * E3(1 - g) + E3(g) * (glow * .7 + .3)
    return col, edge
PIPS = {1: [(0, 0)], 2: [(1, -1), (-1, 1)], 3: [(1, -1), (0, 0), (-1, 1)], 4: [(1, -1), (-1, 1), (-1, -1), (1, 1)], 5: [(1, -1), (-1, 1), (-1, -1), (1, 1), (0, 0)], 6: [(-1, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (1, 1)]}
def die(style, n, c):
    rad = .3; q = np.hypot(np.maximum(np.abs(X) - (.98 - rad), 0), np.maximum(np.abs(Y) - (.98 - rad), 0)) - rad   # signed distance to the rounded square
    q = np.where(q > -rad, q, np.maximum(np.abs(X), np.abs(Y)) - .98); al = np.clip(-q * N / 2, 0, 1)
    h = .16 * np.sqrt(np.clip(1 - np.clip(1 + q / .2, 0, 1) ** 2, 0, 1)); pip = np.zeros_like(X); r = .17
    for x, y in PIPS[n]:
        p = np.hypot(X - x * .48, Y - y * .48); h = h - .07 * np.sqrt(np.clip(1 - (p / r) ** 2, 0, 1)); pip = np.maximum(pip, np.clip((r - p) * N / 2, 0, 1))
    base, mark = rgb(c['face']), rgb(c['pip']); d, s = light(h, .3, 22, .8)
    tex = 1 + (.1 * noise(21, 6, 6, 5) if style == 'ember' else 0)
    col = E3(d * tex) * base + E3(s) * .8
    if style == 'neon':
        rim = bump(q, -.05, .035); col = base * E3(.8 + .3 * d) + mark * E3(rim * .9 + nd.gaussian_filter(np.maximum(pip, rim), 12) * .5); m = mark * .75 + .25
    else: m = mark * E3(.55 + .55 * d) + E3(s) * .5
    return col * E3(1 - pip) + m * E3(pip), al

# ------------------------------------------------------------- export
def build(s):
    p = s['src']; d = OUT / s['id']; d.mkdir(parents=True, exist_ok=True)
    im = clean_board(p['file'], p); x0, y0, w, h = p['crop']; al = outline(im, p); crop = im[y0:y0 + h, x0:x0 + w] / 255
    if p.get('tone'): crop = np.clip(crop * np.array(p['tone']), 0, 1)
    hole = Image.new('L', (w * 4, h * 4)); q = ImageDraw.Draw(hole)
    for a, b, c, e in p['fields']: q.rectangle([(a - x0) * 4, (b - y0) * 4, (c - x0) * 4, (e - y0) * 4], fill=255)
    hole = np.asarray(hole.resize((w, h), Image.LANCZOS)) / 255; wide = nd.grey_dilation(hole, (13, 13))
    Image.fromarray((np.dstack([crop, wide]) * 255 + .5).astype(np.uint8), 'RGBA').save(d / 'board-bg.png', optimize=True)
    Image.fromarray((np.dstack([crop, al * (1 - hole)]) * 255 + .5).astype(np.uint8), 'RGBA').save(d / 'frame.png', optimize=True)
    ck = {k: png(*checker(s['style'], k == 'dark', s['pieces'][k]), d / f'checker-{k}.png', 192) for k in ('light', 'dark')}
    dc = [png(*die(s['style'], n, s['pieces']['die']), d / f'dice-{n}.png', 168) for n in range(1, 7)]
    k = p['pw'] / 30.6; u = lambda v: round(v / k, 2)
    pts = []
    for i in range(24):  # 0..5 bottom right (right to left), 6..11 bottom left, 12..17 top left, 18..23 top right
        c = [p['L'] + j * p['pw'] for j in range(6)] + [p['R'] + j * p['pw'] for j in range(6)]; row = p['top'] if i >= 12 else p['bottom']
        pts.append({'x': u((c[i - 12] if i >= 12 else c[11 - i]) - x0), 'base': u(row[0] - y0), 'tip': u(row[1] - y0)})
    box = lambda b: [u(b[0] - x0), u(b[1] - y0), u(b[2] - b[0]), u(b[3] - b[1])]
    board = {'w': u(w), 'h': u(h), 'pointWidth': 30.6, 'points': pts, 'bar': {'x': u(p['bar'][0] - x0), 'top': [u(v - y0) for v in p['bar'][1]], 'bottom': [u(v - y0) for v in p['bar'][2]]},
             'field': {'left': [u(p['fields'][0][0] - x0), u(p['fields'][0][2] - x0)], 'right': [u(p['fields'][1][0] - x0), u(p['fields'][1][2] - x0)], 'top': u(p['fields'][0][1] - y0), 'bottom': u(p['fields'][0][3] - y0)},
             'trays': {a: box(b) for a, b in p['trays'].items()}}
    # preview: the board with the opening position
    pv = Image.fromarray((np.dstack([crop, al]) * 255).astype(np.uint8), 'RGBA'); D = int(p['pw'] * .95)
    for who, sign in (('light', 0), ('dark', 1)):
        c = ck[who].resize((D, D), Image.LANCZOS)
        for own, n in ((24, 2), (13, 5), (8, 3), (6, 5)):
            t = pts[(25 - own if sign else own) - 1]; dr = 1 if t['base'] < board['h'] / 2 else -1
            for j in range(n): pv.alpha_composite(c, (int(t['x'] * k - D / 2), int(t['base'] * k + dr * (D / 2 + 2 + j * D * (.84 if n > 4 else .98)) - D / 2)))
    bg = Image.new('RGBA', pv.size, s['palette']['bg3'] + 'ff' if len(s['palette']['bg3']) == 7 else s['palette']['bg3']); bg.alpha_composite(pv); bg.convert('RGB').resize((480, round(480 * h / w)), Image.LANCZOS).save(d / 'preview.png', optimize=True)
    names = {'boardBg': 'board-bg.png', 'frame': 'frame.png', 'checkerLight': 'checker-light.png', 'checkerDark': 'checker-dark.png', 'dice': [f'dice-{n}.png' for n in range(1, 7)], 'preview': 'preview.png'}
    motion = []
    for i, body in enumerate(s.get('motion', []), 1):            # drawn tumbling frames, where the art exists
        Image.open(ROOT / f'art-src/skins/motion/spin-{i}.png').save(d / f'spin-{i}.png', optimize=True); motion.append({'src': f"{s['id']}/spin-{i}.png", 'body': body})
    print(s['id'], sum(f.stat().st_size for f in d.iterdir()) // 1024, 'KB')
    return {'id': s['id'], 'name': s['name'], 'note': s['note'], 'palette': s['palette'], 'fallback': s['fallback'], 'pieces': s['pieces'], 'images': {a: (f"{s['id']}/{b}" if isinstance(b, str) else [f"{s['id']}/{z}" for z in b]) for a, b in names.items()}, 'board': board, **({'motion': motion} if motion else {})}

if __name__ == '__main__':
    data = {'version': 1, 'default': CFG['skins'][0]['id'], 'skins': [build(s) for s in CFG['skins']]}
    t = json.dumps(data, ensure_ascii=False, indent=1)
    import re
    t = re.sub(r'\{\s+"x": ([\d.]+),\s+"base": ([\d.]+),\s+"tip": ([\d.]+)\s+\}', r'{ "x": \1, "base": \2, "tip": \3 }', t); t = re.sub(r'\[\s+([\d.,\s]+?)\s+\]', lambda m: '[' + re.sub(r'\s+', ' ', m[1]) + ']', t)
    (OUT / 'skins.json').write_text(t); (ROOT / 'apps/web/src/skins').mkdir(exist_ok=True); (ROOT / 'apps/web/src/skins/fallback.json').write_text(t)
