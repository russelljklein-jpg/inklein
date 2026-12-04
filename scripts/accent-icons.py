"""App icons in every accent color, so a home-screen or dock icon matches the color the student picked.

Writes web/public/icons/<hex>/{apple-touch-icon,icon-192,icon-512,icon-maskable-512}.png and a manifest that uses
them. The mark is the same white iK as web/public/icon.svg; only the tile color changes. Re-run after changing the
mark or the accent list:  python3 scripts/accent-icons.py   (needs Playwright with Chromium).
"""
import json, os, re
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', 'web')
ACCENTS = re.search(r"export const ACCENTS = \[([^\]]+)\]", open(f'{ROOT}/src/views/colors.ts').read()).group(1)
ACCENTS = [a.strip().strip("'") for a in ACCENTS.split(',')]
src = open(f'{ROOT}/public/icon.svg').read()
mark = src[src.index('<g '):src.rindex('</svg>')]

def svg(tile: str, rounded: bool, scale: float = 1.0) -> str:
    g = mark if scale == 1 else f'<g transform="translate(32 32) scale({scale}) translate(-32 -32)">{mark}</g>'
    bg = f'<rect width="64" height="64" rx="14" fill="{tile}"/>' if rounded else f'<rect width="64" height="64" fill="{tile}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{bg}{g}</svg>'

base = json.load(open(f'{ROOT}/public/manifest.webmanifest'))
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    def png(markup: str, size: int, out: str):
        pg.set_viewport_size({'width': size, 'height': size})
        pg.set_content(f'<html><body style="margin:0;background:transparent">{markup.replace("<svg ", f"<svg width=\"{size}\" height=\"{size}\" ", 1)}</body></html>')
        pg.screenshot(path=out, omit_background=True, clip={'x': 0, 'y': 0, 'width': size, 'height': size})
    for a in ACCENTS:
        d = f'{ROOT}/public/icons/{a[1:].lower()}'
        os.makedirs(d, exist_ok=True)
        png(svg(a, False), 180, f'{d}/apple-touch-icon.png')     # iOS rounds the corners itself
        png(svg(a, True), 192, f'{d}/icon-192.png')
        png(svg(a, True), 512, f'{d}/icon-512.png')
        png(svg(a, False, 0.82), 512, f'{d}/icon-maskable-512.png')   # room for Android's circle crop
        m = dict(base)
        m.update({'id': '../../', 'start_url': '../../', 'scope': '../../', 'theme_color': a,
                  'icons': [{'src': 'icon-192.png', 'sizes': '192x192', 'type': 'image/png', 'purpose': 'any'},
                            {'src': 'icon-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'any'},
                            {'src': 'icon-maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]})
        json.dump(m, open(f'{d}/manifest.webmanifest', 'w'), indent=1)
    b.close()
print('icons for', len(ACCENTS), 'accents')
