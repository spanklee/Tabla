"""Packs the whole solo game into one HTML file (preview without a server or service worker).
  npm run build:single   ->  apps/web/dist-single/tabla.html
"""
import base64, io, json, re
from pathlib import Path
from PIL import Image
R = Path(__file__).resolve().parent.parent / 'apps/web'
D = R / 'dist-single'
b64 = lambda p, mime: f'data:{mime};base64,' + base64.b64encode(p.read_bytes()).decode()
html = (D / 'index.html').read_text()
css = next((D / 'assets').glob('*.css')).read_text()
# woff2 alone is enough for every browser this build targets
css = re.sub(r',\s*url\([^)]*\.woff\)\s*format\("woff"\)', '', css)
css = re.sub(r'url\(\.?/?(?:assets/)?([^)]*\.woff2)\)', lambda m: f'url({b64(D / "assets" / m[1], "font/woff2")})', css)
main = next(p for p in (D / 'assets').glob('*.js') if 'worker' not in p.name)
worker = next((D / 'assets').glob('ai.worker*.js')).read_text()
js = main.read_text()
js, n = re.subn(r'new Worker\(new URL\(""\+new URL\("[^"]+",import\.meta\.url\)\.href,import\.meta\.url\)', 'new Worker(URL.createObjectURL(new Blob([document.getElementById("ai").textContent],{type:"text/javascript"}))', js, count=1)
assert n == 1, 'worker call not found'
assert '</script' not in js + worker
T = R / 'public/assets/skins'
def webp(p):  # the preview page has to stay small; the project itself ships the PNG files
    o = io.BytesIO(); Image.open(p).save(o, 'WEBP', quality=88, alpha_quality=95, method=6); return 'data:image/webp;base64,' + base64.b64encode(o.getvalue()).decode()
skins = {'json': json.loads((T / 'skins.json').read_text()), 'img': {f'{p.parent.name}/{p.name}': webp(p) for p in sorted(T.glob('*/*.png'))}}
html = re.sub(r'\s*<(?:script|link)[^>]*(?:assets/|webmanifest|icon-192)[^>]*>(?:</script>)?', '', html)
html = html.replace('</head>', '<style>' + css + '</style>\n</head>')
html = html.replace('</body>', '<script type="text/plain" id="ai">' + worker + '</script>\n<script>__SKINS__=' + json.dumps(skins, ensure_ascii=False) + '</script>\n<script type="module">' + js + '</script>\n</body>')
(D / 'tabla.html').write_text(html)
print((D / 'tabla.html').stat().st_size // 1024, 'KB')
