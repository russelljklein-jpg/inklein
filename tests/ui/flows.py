"""End-to-end UI flows against the mock backend build (VITE_MOCK=1, served on :4173). Fails loudly on any broken step."""
import asyncio, re, sys
from playwright.async_api import async_playwright, expect

BASE = 'http://localhost:4173/kestrel/?now=2026-12-01T15:00:00-05:00'
results = []

async def step(name, coro):
  try:
    await coro; results.append((name, 'ok'))
  except Exception as e:
    results.append((name, 'FAIL: ' + str(e).split('\n')[0][:200]))

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch()
    ctx = await b.new_context(viewport={'width': 1360, 'height': 900})
    pg = await ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))

    async def done_and_undo():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      card = pg.locator('.acard', has_text='Read Act III')
      await card.locator('.check').click()
      await expect(card).to_have_class(re.compile('done'))
      await pg.locator('.toast button', has_text='Undo').click()
      await expect(card).not_to_have_class(re.compile('done'))
    await step('mark done, then undo', done_and_undo())

    async def plan_from_menu():
      await pg.goto(BASE + '#/assignments'); await pg.wait_for_timeout(400)
      card = pg.locator('.acard', has_text='Problem set 9')
      before = await card.locator('.a-meta').inner_text()
      await card.click(button='right')
      await pg.locator('.menu button', has_text='Tomorrow').click()
      await expect(card.locator('.badge', has_text='Plan: Tomorrow')).to_be_visible()
      after = await card.locator('.a-meta').inner_text()
      due = lambda t: re.search(r'\w{3} 11:59\S*\s*PM', t).group(0)
      assert due(before) == due(after), (before, after)   # the deadline didn't move
    await step('plan from the right-click menu without touching the deadline', plan_from_menu())

    async def drag_in_week():
      await pg.goto(BASE + '#/assignments?view=week'); await pg.wait_for_timeout(400)
      src = pg.locator('.wcol').nth(5).locator('.acard', has_text='Essay draft')   # due Saturday
      dst = pg.locator('.wcol').nth(2)                                               # Wednesday
      await src.drag_to(dst)
      await expect(pg.locator('.wcol').nth(2).locator('.plan-chip', has_text='Essay draft')).to_be_visible()
      await expect(pg.locator('.wcol').nth(5).locator('.acard', has_text='Essay draft')).to_be_visible()   # still under its due day
    await step('drag in week view plans work, deadline stays', drag_in_week())

    async def detail_locked_due():
      await pg.goto(BASE + '#/assignments'); await pg.wait_for_timeout(300)
      await pg.locator('.acard', has_text='Unit 4 Test').locator('.a-main').click()
      panel = pg.locator('.panel')
      await expect(panel.get_by_text('Set by your teacher in Classroom')).to_be_visible()
      await panel.locator('.seg[aria-label=Importance] button', has_text='Critical').click()
      await expect(panel.locator('.seg[aria-label=Importance] button[aria-pressed=true]')).to_have_text('Critical')
      await panel.locator('button[aria-label=Close]').click()
    await step('assignment detail: imported deadline is locked, importance editable', detail_locked_due())

    async def grade_entry():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(300)
      await pg.locator('.gcard', has_text='Biology').click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.grade-hero .pc')).to_have_text('86.5%')
      await pg.locator('tr', has_text='Unit 4 Test').click()
      panel = pg.locator('.panel')
      await panel.locator('input[aria-label="Points earned"]').fill('95')
      await panel.locator('input[aria-label="Points earned"]').press('Enter')
      await pg.wait_for_timeout(300)
      # Tests: (88+78+95)/300 = 87 → .5*87 + 27 + 18 = 88.5
      await expect(pg.locator('.grade-hero .pc')).to_have_text('88.5%')
      await expect(pg.locator('tr', has_text='Unit 4 Test').locator('.badge', has_text='yours')).to_be_visible()
      await panel.locator('button[aria-label=Close]').click()
    await step('enter a grade and the class grade recalculates', grade_entry())

    async def policy_weights():
      await pg.locator('button', has_text='Grading policy').click()
      row = pg.locator('.modal .card').nth(0)
      w = row.locator('input[aria-label="Weight percent"]')
      await w.fill('60'); await w.blur(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.modal').get_by_text('Total 110%')).to_be_visible()
      await w.fill('50'); await w.blur(); await pg.wait_for_timeout(300)
      await pg.locator('.modal .seg[aria-label="Missing work"] button', has_text='Not sure').click()
      await pg.locator('.modal button', has_text='Done').click()
    await step('edit category weights and missing-work policy', policy_weights())

    async def what_if():
      await pg.locator('input[placeholder="93"]').fill('90')
      txt = await pg.locator('.section', has_text='What if').inner_text()
      assert 'You need at least' in txt or 'stay at or above' in txt, txt
      before = await pg.locator('.grade-hero .pc').inner_text()
      await pg.locator('input[placeholder="90"]').fill('100'); await pg.locator('button', has_text='Try it').click()
      await expect(pg.locator('.grade-hero').get_by_text('What-if')).to_be_visible()
      assert await pg.locator('.grade-hero .pc').inner_text() == before   # actual grade untouched
    await step('what-if shows a target score and never changes the actual grade', what_if())

    async def suggest_and_add():
      await pg.goto(BASE + '#/calendar'); await pg.wait_for_timeout(400)
      n0 = await pg.locator('.ev.session').count()
      await pg.locator('button', has_text='Suggest times').click()
      await expect(pg.locator('.ev.suggest').first).to_be_visible()
      await pg.locator('.ev.suggest .yes').first.click(); await pg.wait_for_timeout(300)
      assert await pg.locator('.ev.session').count() == n0 + 1
    await step('suggest study times and accept one', suggest_and_add())

    async def balance():
      await pg.locator('button', has_text='heavy day').click()
      await expect(pg.locator('.move').first).to_be_visible()
      title = await pg.locator('.move b').first.inner_text()
      await pg.locator('.move button', has_text='Move it').first.click(); await pg.wait_for_timeout(300)
      assert title, 'no move'
    await step('balance my week proposes and applies a move', balance())

    async def add_assignment():
      await pg.goto(BASE + '#/assignments'); await pg.wait_for_timeout(300)
      await pg.locator('.page-head button', has_text='Add').click()
      await pg.locator('.modal input[placeholder="Chapter 7 questions"]').fill('Poem analysis')
      await pg.locator('.modal input[type=date]').fill('2026-12-03')
      await pg.locator('.modal-foot button', has_text='Add').click()
      await expect(pg.locator('.acard', has_text='Poem analysis')).to_be_visible()
    await step('add an assignment', add_assignment())

    async def dark_mode():
      await pg.goto(BASE + '#/settings/display'); await pg.wait_for_timeout(300)
      await pg.locator('.seg button', has_text='Dark').click(); await pg.wait_for_timeout(300)
      assert await pg.evaluate('document.documentElement.dataset.theme') == 'dark'
    await step('switch to dark mode', dark_mode())

    async def onboarding():
      o = await ctx.new_page()
      await o.goto(BASE + '&empty#/'); await o.wait_for_timeout(500)
      await o.locator('button', has_text='Continue').click()
      await o.locator('button', has_text='Connect Classroom').click(); await o.wait_for_timeout(800)
      await expect(o.get_by_text(re.compile(r'Found \d+ class'))).to_be_visible(timeout=8000)
      await o.locator('button', has_text='Continue').click()
      await o.locator('button', has_text='Skip').click(); await o.wait_for_timeout(500)
      await expect(o.locator('h1', has_text='Good afternoon')).to_be_visible()
    await step('onboarding: about you, connect Classroom, see results, skip calendar', onboarding())

    async def mobile_menu():
      m = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
      mp = await m.new_page(); await mp.goto(BASE + '#/assignments'); await mp.wait_for_timeout(400)
      await mp.locator('.acard', has_text='Problem set 9').locator('button[aria-label^="More"]').tap()
      await expect(mp.locator('.menu.sheet')).to_be_visible()
      await mp.locator('.menu button', has_text='Mark done').tap()
      await expect(mp.locator('.toast')).to_contain_text('Done')
      await m.close()
    await step('phone: ⋯ opens the same actions as a bottom sheet', mobile_menu())

    for n, r in results: print(('✓ ' if r == 'ok' else '✗ ') + n + ('' if r == 'ok' else '  ' + r))
    print('page errors:', errs[:5])
    await b.close()
    sys.exit(0 if all(r == 'ok' for _, r in results) and not errs else 1)

asyncio.run(main())
