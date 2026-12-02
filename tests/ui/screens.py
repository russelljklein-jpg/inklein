"""Screenshots of every page at desktop and phone sizes against the mock backend. Usage: python3 tests/ui/screens.py [names...]"""
import asyncio, sys
from playwright.async_api import async_playwright
BASE = 'http://localhost:4173/inklein/?now=2026-12-01T15:00:00-05:00'
PAGES = {'dash': '#/', 'work': '#/assignments', 'week': '#/assignments?view=week', 'cal': '#/calendar', 'grades': '#/grades', 'bio': None, 'insights': '#/insights', 'settings': '#/settings/connections', 'signin': 'SIGNIN', 'onb': 'ONB'}
async def main():
  want = sys.argv[1:] or list(PAGES)
  async with async_playwright() as p:
    b = await p.chromium.launch()
    for size, vp in [('d', {'width': 1360, 'height': 900}), ('m', {'width': 390, 'height': 844})]:
      ctx = await b.new_context(viewport=vp, device_scale_factor=1 if size == 'd' else 2)
      pg = await ctx.new_page()
      errs = []
      pg.on('pageerror', lambda e: errs.append(str(e)))
      pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
      for name in want:
        h = PAGES[name]
        if h == 'SIGNIN': await pg.goto(BASE + '&signedout#/')
        elif h == 'ONB': await pg.goto(BASE + '&empty#/')
        elif h is None:
          await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500); await pg.click('text=Biology'); 
        else: await pg.goto(BASE + h)
        await pg.wait_for_timeout(700)
        await pg.screenshot(path=f'shots/{name}-{size}.png', full_page=True)
      print(size, 'errors:', errs[:5])
      await ctx.close()
    await b.close()
asyncio.run(main())
