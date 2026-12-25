"""Pictures for the help guides (web/public/help), taken from the sample data.
Run after the app changes how something in a guide looks: VITE_MOCK=1 npx vite build --config web/vite.config.ts, preview it on
port 4173, then python3 tests/ui/help_shots.py [names...]. Browsers keep pictures by address (web/public/sw.js), so when
a picture changes, also raise its ?v= number in the guide. Needs playwright, Pillow and Google Chrome."""
import io, sys
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = 'http://localhost:4173/?now=2026-12-01T15:00:00-05:00'
OUT = Path(__file__).parents[2] / 'web/public/media/help'

def at(pg, page):
    pg.goto(BASE + '#/'); pg.check('.agree input'); pg.click('.btn.primary'); pg.wait_for_timeout(1500)
    pg.add_style_tag(content='.tour, .toasts, .fab, .tabbar { display: none !important }'); pg.mouse.move(2, 2)
    pg.evaluate('h => { location.hash = h }', page); pg.wait_for_timeout(1800)

def setup(pg):
    pg.goto(BASE + '&empty#/')
    pg.wait_for_timeout(1500)
    for _ in range(6):
        if pg.locator('.agree input').count(): pg.check('.agree input')
        if pg.locator('.imp-classes > div').count() > 3: break
        b = pg.locator('.btn.primary:not([disabled])').first
        if b.count(): b.click()
        pg.wait_for_timeout(1500)
    pg.wait_for_timeout(9000)
    pg.locator('.imp-classes [role=switch]').last.click(); pg.wait_for_timeout(600)
    pg.add_style_tag(content='.imp-classes { max-height: none !important }')
    return pg.locator('.imp-classes')

def today(pg):
    at(pg, '/')
    pg.add_style_tag(content='.day.today { padding: 18px 18px 12px !important } .day.today .day-head { position: static !important }')
    return pg.locator('.day.today[data-drop]')

def spread(pg):
    at(pg, '/calendar')
    pg.click('.cal-plan'); pg.click('text=Spread out my work'); pg.wait_for_timeout(900)
    return pg.locator('.cal-list')

def week(pg):
    at(pg, '/calendar')
    return pg.locator('.calv')

def repeat(pg):
    at(pg, '/calendar')
    pg.click('.cal-new'); pg.click('text=Study time or event'); pg.wait_for_timeout(500)
    m = pg.locator('.modal').last
    m.get_by_text('Event', exact=True).click(); m.get_by_placeholder('Soccer practice').fill('Soccer practice')
    m.get_by_text('Repeat or invite people').click(); m.get_by_text('7-day', exact=True).click(); pg.wait_for_timeout(500)
    return m

def klass(pg):
    at(pg, '/grades')
    pg.locator('.class-row').nth(0).click(); pg.wait_for_timeout(2500)
    return pg.locator('.grade-hero')

def fix(pg):
    klass(pg); pg.get_by_role('button', name='Fix a grade').click(); pg.wait_for_timeout(700)
    return pg.locator('.modal').last

def whatif(pg):
    klass(pg); w = pg.locator('.whatif .card')
    r = w.locator('input[type=range]')
    if r.count(): r.first.fill('23')
    pg.wait_for_timeout(900)
    return w

def gpa(pg):
    at(pg, '/grades')
    if not pg.locator('.gpa-add').count(): pg.locator('.gpa-stat').last.click()
    pg.click('.gpa-add'); pg.wait_for_timeout(700)
    return pg.locator('.modal').last

def looks(pg):
    at(pg, '/settings/look')
    return pg.locator('.theme-cards')

SHOTS = {f.__name__: f for f in (setup, today, spread, week, repeat, klass, fix, whatif, gpa, looks)}

if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
        for name in sys.argv[1:] or SHOTS:
            pg = b.new_context(viewport={'width': {'klass': 820, 'whatif': 820, 'looks': 640, 'week': 1040, 'today': 1040}.get(name, 1200), 'height': 820}, device_scale_factor=2, color_scheme='light', timezone_id='America/New_York').new_page()
            pg.set_default_timeout(8000)
            png = SHOTS[name](pg).screenshot()
            im = Image.open(io.BytesIO(png)).convert('RGB')
            if name in ('today', 'spread', 'repeat', 'gpa', 'fix'): im = im.crop((0, 6, im.width, im.height))   # a sliver of what's behind it
            if name == 'spread': im = im.crop((0, 0, im.width, 780))   # the chart and the first suggestion
            if im.width > 1400: im = im.resize((1400, round(im.height * 1400 / im.width)), Image.LANCZOS)
            im.save(OUT / f'{name}.webp', quality=82)
            print(name, im.size)
        b.close()
