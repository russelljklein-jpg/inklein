"""End-to-end UI flows against the mock backend build (VITE_MOCK=1, served on :4173). Fails loudly on any broken step."""
import asyncio, re, sys
from playwright.async_api import async_playwright, expect

BASE = 'http://localhost:4173/?now=2026-12-01T15:00:00-05:00&agreed&notips'
results = []

PAGE = None
ONLY = [a.lower() for a in sys.argv[1:]]   # run just the steps whose names contain these words

# Today's sections start closed. Most steps work on tasks inside them, so they start with everything but Completed opened.
OPEN = "localStorage.getItem('inklein.shut') ?? localStorage.setItem('inklein.shut', JSON.stringify({ 'w:this': false, 'w:next': false, later: false, nodate: false }))"

async def step(name, coro):
  if ONLY and not any(w in name.lower() for w in ONLY):
    coro.close(); return
  try:
    await coro; results.append((name, 'ok'))
  except Exception as e:
    if PAGE:   # a picture of the moment it failed
      try: await PAGE.screenshot(path=f'/tmp/flow-fail-{len(results)}.png')
      except Exception: pass
    results.append((name, 'FAIL: ' + (str(e)[:3000] if ONLY else str(e).split('\n')[0][:200])))

async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch()
    ctx = await b.new_context(viewport={'width': 1360, 'height': 900})
    await ctx.add_init_script(OPEN)
    pg = await ctx.new_page()
    global PAGE; PAGE = pg
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))

    DAY = lambda d: pg.locator(f'[data-drop="{d}"]')
    async def done_and_undo():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      row = pg.locator('.task', has_text='Read Act III')
      await row.locator('.check').click()
      await expect(row).to_have_class(re.compile('done'))
      await pg.locator('.toast button', has_text='Undo').click()
      await expect(pg.locator('.task', has_text='Read Act III')).not_to_have_class(re.compile('done'))
    await step('mark done, then undo', done_and_undo())

    async def print_pages():
      import tempfile, os
      async def paper():   # a real print: it fires the same event as Ctrl+P
        f = os.path.join(tempfile.gettempdir(), 'inklein-print.pdf')
        await pg.pdf(path=f, prefer_css_page_size=True)
        return await pg.evaluate("({ text: document.getElementById('print-sheet')?.textContent ?? '', page: document.getElementById('print-page')?.textContent ?? '' })")
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      r = await paper()
      assert 'Read Act III' in r['text'] and 'Rest of this week' in r['text'] and 'portrait' in r['page'], r
      await expect(pg.locator('#print-sheet')).to_be_hidden()
      await pg.goto(BASE + '#/calendar'); await pg.wait_for_timeout(500)
      r = await paper()
      assert 'November 30 – December 6' in r['text'] and 'Schedule' in r['text'] and 'landscape' in r['page'], r
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      assert (await paper())['text'] == ''   # other pages print as they are
    await step('print Today as a checklist and Calendar as a calendar', print_pages())

    async def undo_keys():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(500)
      one, two = pg.locator('.task', has_text='Read Act III'), pg.locator('.task', has_text='Lab report')
      done = re.compile('done')
      await one.locator('.check').click(); await expect(one).to_have_class(done)
      await two.locator('.check').click(); await expect(two).to_have_class(done)
      await pg.keyboard.press('Control+z')   # newest first
      await expect(two).not_to_have_class(done); await expect(one).to_have_class(done)
      await expect(pg.locator('.toast', has_text='Undid')).to_be_visible()
      # In a text box the keys take back letters, never tasks.
      await pg.keyboard.press('/'); await pg.wait_for_timeout(200)
      await pg.keyboard.type('abc'); await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(300)
      await expect(one).to_have_class(done)
      await pg.keyboard.press('Escape')
      await pg.keyboard.press('Meta+z')
      await expect(one).not_to_have_class(done)
      await pg.keyboard.press('Meta+z')
      await expect(pg.locator('.toast', has_text='Nothing to undo')).to_be_visible()
    await step('undo with the keyboard', undo_keys())

    async def classroom_resize():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_selector('#splash', state='detached')
      await pg.evaluate("localStorage.removeItem('ik.win.classroom')")
      async def show(q):
        await q.locator('.task a[title="Instructions and files, inside Inklein"]').first.evaluate('n => n.click()')
        await q.wait_for_selector('.cwin'); await q.wait_for_timeout(400)
        return await q.locator('.cwin').bounding_box()
      async def drag(q, x, y, dx, dy):
        await q.mouse.move(x, y); await q.mouse.down(); await q.mouse.move(x + dx, y + dy, steps=6); await q.mouse.up(); await q.wait_for_timeout(100)
        return await q.locator('.cwin').bounding_box()
      near = lambda a, b: abs(a - b) < 2
      s = await show(pg)
      t = await drag(pg, s['x'] + 2, s['y'] + 300, -120, 0)
      assert near(t['width'], s['width'] + 120) and near(t['x'] + t['width'], s['x'] + s['width']), ('left edge', s, t)
      u = await drag(pg, t['x'] + t['width'] - 2, t['y'] + 300, 90, 0)
      assert near(u['width'], t['width'] + 90) and near(u['x'], t['x']), ('right edge', t, u)
      v = await drag(pg, u['x'] + u['width'] - 9, u['y'] + u['height'] - 9, -150, -140)
      assert near(v['width'], u['width'] - 150) and near(v['height'], u['height'] - 140), ('corner', u, v)
      await pg.screenshot(path='/tmp/classroom-window.png')
      await pg.reload(); await pg.wait_for_selector('#splash', state='detached')
      w = await show(pg)
      assert near(w['width'], v['width']) and near(w['height'], v['height']), ('remembered', v, w)
      m = await b.new_context(viewport={'width': 390, 'height': 844}); await m.add_init_script(OPEN)
      q = await m.new_page(); await q.goto(BASE + '#/'); await q.wait_for_selector('#splash', state='detached')
      s = await show(q); t = await drag(q, 60, s['y'] + 20, 0, 250)
      assert near(t['height'], s['height'] - 250), ('phone sheet', s, t)
      await q.screenshot(path='/tmp/classroom-phone.png')
      await m.close()
    await step('resize the Classroom window', classroom_resize())

    async def missing_all():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(500)
      await expect(pg.locator('.miss-all')).to_have_count(0)   # one or two missing: no button
      await pg.goto(BASE + '&behind#/'); await pg.wait_for_timeout(500)   # a pile of them
      box = pg.locator('.miss-all'); n = int((await box.locator('b').inner_text()).split()[0]); assert n >= 5, n
      await box.locator('.btn').click()
      await expect(box).to_have_count(0)
      await expect(pg.locator('.summary')).not_to_contain_text('missing')
      await expect(pg.locator('.toast')).to_contain_text(f'Marked {n} as done')
      await pg.locator('.toast button', has_text='Undo').click()
      await expect(box.locator('b')).to_have_text(f'{n} missing')
    await step('mark all missing as done, then undo', missing_all())

    async def done_slip():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(500)
      row = pg.locator('.task', has_text='Read Act III')
      await row.locator('.check').click(); await pg.wait_for_timeout(150)
      await row.locator('.check').click(force=True); await pg.wait_for_timeout(1000)   # force: it's mid-animation
      await expect(DAY('2026-12-01').locator('.task', has_text='Read Act III')).not_to_have_class(re.compile('done'))
    await step('a second tap before a finished task leaves keeps it', done_slip())

    async def done_styles():
      await pg.goto(BASE + '#/settings/look'); await pg.reload(); await pg.wait_for_timeout(500)
      await pg.locator('.fine > summary', has_text='Fine-tune').click()
      chips = pg.locator('.dp-chips .chip'); n = await chips.count(); assert n == 14, n
      for i in range(n):   # each one plays on the sample and lands in its count
        await chips.nth(i).click()
        await expect(chips.nth(i)).to_have_attribute('aria-pressed', 'true')
        await expect(pg.locator('.dp-foot')).to_contain_text(f'{i + 1} done')
      await pg.locator('.dp-chips .chip', has_text='Pelican').click()
      await expect(pg.locator('.dp-foot')).to_contain_text(f'{n + 1} done')
      await pg.evaluate("location.hash = '#/'")   # sample data starts over on reload, so stay in the app
      row = DAY('2026-12-01').locator('.day-body > .task', has_text='Read Act III')
      await row.first.locator('.check').click()
      await expect(pg.locator('.fly-bird')).to_be_visible()
      await expect(pg.locator('.done-today')).to_contain_text('1 done today')
      await expect(pg.locator('.fly-layer')).to_have_count(0)
    await step('finish style: every one plays in settings, and Today uses the choice', done_styles())

    async def plan_from_menu():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(400)
      row = pg.locator('.task', has_text='Problem set 9')
      before = await row.locator('.t-meta').inner_text()
      await row.click(button='right')
      await pg.locator('.menu button', has_text='Tomorrow').click(); await pg.wait_for_timeout(300)
      moved = DAY('2026-12-02').locator('.task', has_text='Problem set 9')
      await expect(moved.locator('.t-title')).to_have_text(re.compile('^Work on '))
      after = await moved.locator('.t-meta').inner_text()
      due = lambda t: re.search(r'(Fri|Thu|Sat) 11:59\S*\s*PM', t).group(0)
      assert due(before) == due(after), (before, after)   # the deadline didn't move
    await step('plan from the right-click menu without touching the deadline', plan_from_menu())

    async def menu_more():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(400)
      await pg.locator('.task', has_text='Problem set 9').click(button='right')
      menu = pg.locator('.menu')
      await expect(menu.locator('button', has_text='Critical')).to_have_count(0)      # the rarer choices are one step in
      await menu.locator('button', has_text='Importance, folder, select').click()
      await menu.locator('button', has_text='Critical').click(); await pg.wait_for_timeout(300)
      await expect(menu).to_have_count(0)
      await pg.locator('.task', has_text='Problem set 9').click(button='right')
      await menu.locator('button', has_text='Importance, folder, select').click()
      await expect(menu.locator('button.on', has_text='Critical')).to_be_visible()
      await pg.keyboard.press('Escape')
      await pg.reload(); await pg.wait_for_timeout(500)
    await step('the task menu keeps importance, folder and select one step in', menu_more())

    async def drag(page, handle, target_y, target_x=None):
      box = await handle.bounding_box()
      await page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
      await page.mouse.down()
      await page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 20, steps=4)
      await page.mouse.move(target_x or box['x'] + box['width'] / 2, target_y, steps=12)
      await page.wait_for_timeout(250)
      await page.mouse.up(); await page.wait_for_timeout(500)

    async def drag_to_day():
      await pg.set_viewport_size({'width': 1360, 'height': 2400})
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      src = pg.locator('.task', has_text='Essay draft')            # due Saturday, sits on Friday
      hb = await DAY('2026-12-02').locator('.day-head').bounding_box()
      await drag(pg, src.locator('[data-handle]'), hb['y'] + hb['height'] + 6)
      moved = DAY('2026-12-02').locator('.task', has_text='Essay draft')
      await expect(moved).to_be_visible()
      await expect(moved.locator('.t-meta')).to_contain_text('Sat 11:59')      # deadline unchanged
      await expect(moved.locator('.t-title')).to_have_text(re.compile('^Work on '))
      await expect(pg.locator('.toast', has_text='Moved to tomorrow')).to_be_visible()
    await step('drag a task to another day; its deadline stays', drag_to_day())

    async def sections_closed():
      for size in [{'width': 1360, 'height': 1000}, {'width': 900, 'height': 1500}]:   # beside today, and under it
        c = await b.new_context(viewport=size); q = await c.new_page()
        await q.goto(BASE + '#/'); await q.wait_for_selector('#splash', state='detached'); await q.wait_for_timeout(400)
        heads = q.locator('.week-title'); n = await heads.count(); assert n >= 4, n
        await expect(q.locator('.week-title[aria-expanded=false]')).to_have_count(n)
        await expect(q.locator('.day.today .task').first).to_be_visible()
        # Hold a task over a closed week and it opens, so it can be dropped on a day inside.
        week = q.locator('.week[data-week="w:this"]'); src = q.locator('.day.today .task', has_text='Problem set 9')
        hb = await src.locator('[data-handle]').bounding_box(); wb = await week.locator('.week-head').bounding_box()
        await q.mouse.move(hb['x'] + 5, hb['y'] + 10); await q.mouse.down()
        await q.mouse.move(wb['x'] + 60, wb['y'] + 12, steps=12)
        await expect(week).not_to_have_class(re.compile('shut')); await q.wait_for_timeout(500)
        db = await q.locator('[data-drop="2026-12-02"] .day-head').bounding_box()
        await q.mouse.move(db['x'] + 60, db['y'] + 12, steps=8); await q.wait_for_timeout(150)
        lb = await q.locator('.task.lifted').bounding_box(); assert lb['y'] < db['y'] + 12 < lb['y'] + lb['height'], (lb, db)   # still under the pointer
        await q.mouse.up(); await q.wait_for_timeout(600)
        await expect(q.locator('[data-drop="2026-12-02"] .task', has_text='Problem set 9')).to_be_visible()
        await q.reload(); await q.wait_for_timeout(600)
        await expect(week).to_have_class(re.compile('shut'))   # only the drag opened it
        # One you open yourself stays open.
        await week.locator('.week-title').click(); await expect(week.locator('.task').first).to_be_visible()
        await q.reload(); await q.wait_for_timeout(600)
        await expect(q.locator('.week-title[aria-expanded=true]')).to_have_count(1); await expect(week.locator('.task').first).to_be_visible()
        await c.close()
    await step('Today: every section below today starts closed, a drag opens a week, and one you open stays open', sections_closed())

    async def drag_reorder():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      today = DAY('2026-12-01')
      first = await today.locator('.task .t-title').first.inner_text()
      last = today.locator('.task:not(.done)').last
      fb = await today.locator('.task').first.bounding_box()
      await drag(pg, last.locator('[data-handle]'), fb['y'] + 4)
      titles = await today.locator('.task .t-title').all_inner_texts()
      assert titles[1] == first, titles
      await pg.reload(); await pg.wait_for_timeout(500)
      await pg.set_viewport_size({'width': 1360, 'height': 900})
    await step('drag to reorder within a day', drag_reorder())

    async def drag_blocked():
      await pg.set_viewport_size({'width': 1360, 'height': 2400})
      await pg.goto(BASE + '#/'); await pg.wait_for_selector('#splash', state='detached'); await pg.wait_for_timeout(300)
      src = pg.locator('.task', has_text='Read Act III')           # due today
      hb = await DAY('2026-12-03').locator('.day-head').bounding_box()
      await drag(pg, src.locator('[data-handle]'), hb['y'] + hb['height'] / 2, hb['x'] + 200)
      # It asks first, and Cancel leaves it where it was.
      modal = pg.locator('.modal', has_text='after it')
      await expect(modal).to_be_visible()
      await modal.locator('button', has_text='Cancel').click()
      await expect(DAY('2026-12-01').locator('.task', has_text='Read Act III')).to_be_visible()
      assert await DAY('2026-12-03').locator('.task', has_text='Read Act III').count() == 0
      # Saying yes plans it late; the deadline stays and the row says so.
      hb = await DAY('2026-12-03').locator('.day-head').bounding_box()
      await drag(pg, src.locator('[data-handle]'), hb['y'] + hb['height'] / 2, hb['x'] + 200)
      await pg.locator('.modal button', has_text='Plan it anyway').click()
      moved = DAY('2026-12-03').locator('.task', has_text='Read Act III')
      await expect(moved).to_be_visible()
      await expect(moved.locator('.t-flag.late')).to_have_text('After due date')
      await expect(moved.locator('.t-due')).to_contain_text('today')
      await pg.reload(); await pg.wait_for_timeout(500)
      await pg.set_viewport_size({'width': 1360, 'height': 900})
    await step("dragging work past its due date asks first and keeps the deadline", drag_blocked())

    async def side_by_side():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(700)
      heads = await pg.evaluate("['.now .day.today > .day-head', '.next > .week > .week-head'].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)] })")
      assert heads[0] == heads[1], heads      # Today and the rest of the week start and end level
      await expect(pg.locator('.get-ahead')).to_have_count(0)
      await pg.goto(BASE + '&quiet#/'); await pg.wait_for_timeout(700)   # a break: one thing today
      n = await pg.locator('.day.today .day-body > .task').count(); assert n == 1, n
      first = pg.locator('.get-ahead li').first; name = await first.locator('b').inner_text()
      await first.locator('.btn').click()
      await expect(pg.locator('.day.today .task', has_text=name)).to_be_visible()
      await pg.locator('.next .day.free .day-head').first.click(); await expect(pg.locator('.modal')).to_be_visible(); await pg.keyboard.press('Escape')
    await step('Today in a wide window: level headings, and a quiet day offers what is next', side_by_side())

    async def insights_do():
      await pg.goto(BASE + '#/insights'); await pg.reload(); await pg.wait_for_timeout(1500)
      await expect(pg.locator('.hn')).to_have_count(1)   # the first one starts open
      await pg.locator('.help-open > .help', has_text='Sketchbook').click()
      await expect(pg.locator('.hn')).to_have_count(1)
      await pg.locator('.hn-try input').fill('30'); await expect(pg.locator('.hn-out')).to_contain_text('makes it A 95%')
      chip = pg.locator('.hn-chips .chip').first
      await chip.click(); await expect(pg.locator('.hn-chips .chip[aria-pressed="true"]')).to_have_count(1)
      await pg.locator('.hn-chips .chip[aria-pressed="true"]').click(); await expect(pg.locator('.hn-chips .chip[aria-pressed="true"]')).to_have_count(0)
      await pg.locator('.help-open > .help', has_text='missing').click()
      await pg.locator('.hn-list .check').click(); await expect(pg.locator('.help-open', has_text='missing')).to_have_count(0)
      # The fullest day is open; drag its test a day earlier.
      mon, sun = pg.locator('.dc-day[data-day="2026-12-07"]'), pg.locator('.dc-day[data-day="2026-12-06"]')
      await expect(mon).to_have_attribute('aria-pressed', 'true')
      await pg.locator('.dc-list').scroll_into_view_if_needed(); await pg.wait_for_timeout(700)
      to = await sun.bounding_box()
      await drag(pg, pg.locator('.dc-list li', has_text='Unit 4 Test').locator('.handle'), to['y'] + 60, to['x'] + to['width'] / 2)
      await expect(pg.locator('.dc-list li', has_text='Unit 4 Test')).to_have_count(0)
      await sun.click(); await expect(pg.locator('.dc-list li', has_text='Unit 4 Test')).to_be_visible()
      await pg.goto(BASE + '#/'); await pg.reload()
    await step('Insights: try a score, add study time, clear missing work, drag work to a lighter day', insights_do())

    async def detail_locked_due():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(300)
      row = pg.locator('.task', has_text='Unit 4 Test')
      await row.locator('.t-body').click()
      panel = pg.locator('.panel')
      await expect(panel.locator('.facts3')).to_contain_text('set in Classroom')
      await expect(panel.locator('.facts3')).to_contain_text('of Biology grade')
      assert await panel.locator('input[aria-label="Due date"]').count() == 0   # imported deadline can't be edited
      await panel.locator('details.more-sec > summary').click()                 # rarer settings are one tap away
      await panel.locator('.seg[aria-label=Importance] button', has_text='Critical').click()
      await expect(panel.locator('.seg[aria-label=Importance] button[aria-pressed=true]')).to_have_text('Critical')
      await panel.locator('button[aria-label=Close]').click()
    await step('tap a task to edit it: time, grade share, locked deadline, importance', detail_locked_due())

    async def opens_to_instructions():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(400)
      await pg.locator('.task', has_text='Lab report: osmosis').locator('.t-body').click()
      panel = pg.locator('.panel')
      await expect(panel.locator('.cw-text')).to_contain_text('potato-core osmosis lab')
      await expect(panel.locator('.cw-mat')).to_have_count(3)
      await expect(panel.locator('h3', has_text='Plan')).to_have_count(0)
      await panel.get_by_role('button', name='Edit').click()
      await expect(panel.locator('h3', has_text='Plan')).to_be_visible()
      await panel.get_by_role('button', name='Back to instructions').click()
      await expect(panel.locator('.cw-text')).to_be_visible()
      await panel.get_by_role('button', name='Edit').click()
      await panel.locator('button[aria-label=Close]').click()
      await pg.locator('.task', has_text='Lab report: osmosis').locator('.t-body').click()   # instructions first again
      await expect(panel.locator('.cw-text')).to_be_visible()
      await panel.locator('button[aria-label=Close]').click()
    await step('an assignment opens to its instructions, with Edit there', opens_to_instructions())

    async def grade_entry():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(300)
      await pg.locator('.class-row', has_text='Biology').click(); await pg.wait_for_timeout(1200)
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
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='the total is wrong').click(); await pg.locator('.fix-row', has_text='Set it yourself').click()
      await expect(pg.locator('.modal', has_text='How Biology is graded')).to_be_visible()
      row = pg.locator('.modal .card').nth(0)
      w = row.locator('input[aria-label="Weight percent"]')
      await w.fill('60'); await w.blur(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.modal').get_by_text('Total 110%')).to_be_visible()
      await w.fill('50'); await w.blur(); await pg.wait_for_timeout(300)
      await pg.locator('.modal .seg[aria-label="Missing work"] button', has_text='Not sure').click()
      await pg.locator('.modal button', has_text='Done').click()
    await step('edit category weights and missing-work policy', policy_weights())

    async def what_if():
      before = await pg.locator('.grade-hero .pc').inner_text()     # Unit 4 Test was graded 95 above: 88.5%
      await pg.locator('.whatif select').select_option(label='Lab report: osmosis (20 pts)')   # pick one item at a time
      wi = pg.locator('.wi')
      await wi.locator('input[type=number]').fill('20'); await pg.wait_for_timeout(200)
      # Labs: (18+20)/40 = 95 → 43.5 + 27 + .2*95 = 89.5
      await expect(pg.locator('.wi-result')).to_contain_text('89.5%')
      await wi.locator('input[type=range]').fill('10'); await pg.wait_for_timeout(200)
      await expect(wi.locator('input[type=number]')).to_have_value('10')
      await expect(pg.locator('.wi-result')).to_contain_text('84.5%')
      assert await pg.locator('.grade-hero .pc').inner_text() == before   # actual grade untouched
      await expect(pg.locator('.st-ends')).to_contain_text('A-')   # 88.5%: B+, next cutoff A- at 90
      await expect(pg.locator('tr', has_text='Unit 4 Test').locator('a.row-open')).to_have_attribute('href', re.compile('^https://classroom'))
    await step('what-if: one at a time, never changes the real grade; cutoffs; Classroom links', what_if())

    async def fix_grade():
      await pg.locator('.docs-line').click()   # the line under the grade leads to the same place, at the calculation
      await expect(pg.locator('.modal h2')).to_have_text("Fix how it's calculated")
      await pg.locator('.fix .back').click()
      await expect(pg.locator('.fix-list').last.locator('.fix-row')).to_have_count(4)
      await pg.locator('.fix-row', has_text='One assignment is wrong').click()
      row = pg.locator('.fix-work li', has_text='Unit 4 Test')
      if not await row.count(): await pg.locator('.fix .seg button', has_text='No score').click()
      sel = row.locator('select[aria-label^="Category for"]'); was = await sel.input_value()
      await sel.select_option(''); await expect(sel).to_have_value('')
      await sel.select_option(was); await expect(sel).to_have_value(was)
      await row.get_by_role('button', name="Don't count").click()
      await pg.locator('.fix input[type=search]').fill('unit 4 test')
      await row.get_by_role('button', name='Count').click()
      await row.locator('.fw-name').click()
      await expect(pg.locator('.modal')).to_have_count(0)
      await expect(pg.locator('.panel h3', has_text='Grade')).to_be_visible()
      await pg.locator('.panel button[aria-label=Close]').click()
    await step('fix a grade: one place asks what is off and leads to the fix', fix_grade())

    async def paste():
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='A grade is missing').click(); await pg.locator('.fix-row', has_text='Paste a list').click()
      await pg.locator('.modal textarea').fill('Unit 4 Test\t91\t100\nPop quiz 4/5')
      await expect(pg.locator('.modal .pick')).to_have_count(2)
      await expect(pg.locator('.modal .pick').nth(0)).to_contain_text('Updates')
      await expect(pg.locator('.modal .pick').nth(1)).to_contain_text('New')
      await pg.locator('.modal-foot button', has_text='Save 2').click()
      await expect(pg.locator('.toast', has_text='Saved 2 grades')).to_be_visible()
      await expect(pg.locator('tr', has_text='Pop quiz')).to_be_visible()
      # A long list opens on its latest graded work; the rest is one tap away.
      more = pg.locator('.more-rows')
      await expect(more).to_contain_text('Show all 9 assignments')
      await expect(pg.locator('.tbl tr', has_text='Lab report: osmosis')).to_have_count(0)
      await more.click()
      await expect(pg.locator('.tbl tr', has_text='Lab report: osmosis')).to_be_visible()
    await step("paste grades from a teacher's sheet", paste())

    async def suggest_and_add():
      await pg.goto(BASE + '#/calendar'); await pg.wait_for_timeout(400)
      n0 = await pg.locator('.ev.session').count()
      await pg.locator('.cal-plan').click(); await pg.locator('.menu').get_by_text('Find study times').click()
      await pg.locator('button', has_text='Find times').click()
      await expect(pg.locator('.sug').first).to_be_visible()
      left = await pg.locator('.sug').count()
      await pg.locator('.sug').first.locator('button', has_text='Add').click(); await pg.wait_for_timeout(300)
      n1 = await pg.locator('.ev.session').count()
      assert n1 == n0 + 1, (n0, n1, left)
      if left > 2:
        await pg.locator('button', has_text='Add all').click(); await pg.wait_for_timeout(500)
        await expect(pg.locator('.sug')).to_have_count(0)
        assert await pg.locator('.ev.session').count() > n1   # this week's blocks are on the calendar
    await step('find study times: add one, then add all', suggest_and_add())

    async def balance():
      await pg.locator('.cal-plan').click(); await pg.locator('.menu').get_by_text('Spread out my work').click()
      await expect(pg.locator('.move').first).to_be_visible()
      await expect(pg.locator('.ad-chip.ghost').first).to_be_visible()   # the move shows on the calendar
      await pg.locator('.move button', has_text='Move it').first.click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.toast', has_text='Planned for').first).to_be_visible()
    await step('spread out my work: preview on the calendar, then move', balance())

    async def split_work():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(500)
      rows = pg.locator('.task', has_text='Essay draft: symbolism'); await expect(rows).to_have_count(1)
      await rows.locator('.t-body').click()
      await pg.locator('.split-btn').click()
      box = pg.locator('.modal'); await expect(box.locator('.split-list li')).to_have_count(3)   # 150 minutes, about 45 each
      await box.locator('.seg button', has_text='2').click(); await expect(box.locator('.split-list li')).to_have_count(2)
      await box.locator('.btn.primary').click()
      await expect(pg.locator('.part-list li')).to_have_count(2)
      await pg.keyboard.press('Escape')
      await expect(rows).to_have_count(2)
      days = await rows.evaluate_all("l => l.map(x => x.closest('[data-drop]').dataset.drop)"); assert len(set(days)) == 2 and max(days) < '2026-12-05', days
      # Drag one part to another day: only that part moves.
      box2 = await rows.last.locator('[data-handle]').bounding_box(); to = '2026-12-04' if max(days) != '2026-12-04' else '2026-12-03'
      await rows.last.locator('[data-handle]').scroll_into_view_if_needed(); box2 = await rows.last.locator('[data-handle]').bounding_box(); tgt = await DAY(to).locator('.day-head').bounding_box()
      await pg.mouse.move(box2['x'] + 8, box2['y'] + 8); await pg.mouse.down(); await pg.mouse.move(tgt['x'] + 100, tgt['y'] + 20, steps=12); await pg.wait_for_timeout(100); await pg.mouse.up(); await pg.wait_for_timeout(500)
      await expect(DAY(to).locator('.task', has_text='Essay draft: symbolism')).to_have_count(1)
      await expect(rows).to_have_count(2)
      # One part done leaves the other; the last one finishes the assignment, and undo brings that part back.
      await rows.first.locator('.check').click(); await expect(pg.locator('.toast', has_text='Part 1 of 2 done')).to_be_visible()
      await expect(pg.locator('.task:not(.done)', has_text='Essay draft: symbolism')).to_have_count(1)
      await pg.locator('.task:not(.done)', has_text='Essay draft: symbolism').locator('.check').click()
      await expect(pg.locator('.task:not(.done)', has_text='Essay draft: symbolism')).to_have_count(0)
      last = pg.locator('.toast', has_text=re.compile('^Done')); await expect(last).to_be_visible()
      await last.locator('button', has_text='Undo').click()
      open_ = pg.locator('.task:not(.done)', has_text='Essay draft: symbolism'); await expect(open_).to_have_count(1); await expect(open_).to_contain_text('Part 2 of 2')
    await step('split a long assignment: parts on their own days, each checked off', split_work())

    async def add_assignment():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(300)
      await pg.locator('.fab').click()
      await pg.locator('.menu button', has_text='Task').click()
      await pg.locator('.modal input[placeholder="Chapter 7 questions"]').fill('Poem analysis')
      await pg.locator('.modal input[type=date]').fill('2026-12-03')
      await pg.locator('.modal-foot button', has_text='Add').click()
      poem = lambda d: DAY(d).locator('.task', has_text='Poem analysis')
      await expect(poem('2026-12-03')).to_be_visible()   # sits on the day it's due
      # The day before, when that's picked in Settings. Work put on a day by hand stays there.
      async def show(which):
        await pg.goto(BASE + '#/settings/general'); await pg.locator('.seg[aria-label="Show assignments"] button', has_text=which).click()
        await pg.goto(BASE + '#/'); await pg.wait_for_timeout(300)
      mine = pg.locator('[data-drop]', has=pg.locator('.task', has_text='Lab report: osmosis')); day = await mine.get_attribute('data-drop')
      await show('Day before'); await expect(poem('2026-12-02')).to_be_visible(); await expect(poem('2026-12-03')).to_have_count(0)
      await expect(mine).to_have_attribute('data-drop', day)
      await show("Day it's due"); await expect(poem('2026-12-03')).to_be_visible()
    await step('add an assignment', add_assignment())

    async def looks():
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(300)
      await pg.locator('.theme-card', has_text='Glass').click(); await pg.wait_for_timeout(300)
      assert await pg.evaluate('document.documentElement.dataset.look') == 'glass'
      await pg.locator('.seg button', has_text='Dark').click(); await pg.wait_for_timeout(300)
      assert await pg.evaluate('document.documentElement.dataset.mode') == 'dark'
      await pg.locator('.swatch[aria-label="#2f7d4f"]').first.click(); await pg.wait_for_timeout(200)
      assert '2f7d4f' in await pg.evaluate("document.documentElement.style.getPropertyValue('--accent')")
      await pg.reload(); await pg.wait_for_timeout(600)
      assert await pg.evaluate('document.documentElement.dataset.look') == 'glass'   # saved
      await pg.locator('.theme-card', has_text='Bold').click(); await pg.locator('.seg button', has_text='Light').click()
      head = lambda: pg.evaluate('document.documentElement.dataset.header')
      assert await head() == 'bright'   # the default
      await pg.locator('details.fine > summary', has_text='Fine-tune').click()
      await pg.locator('.head-pick', has_text='Deep').click(); await pg.reload(); await pg.wait_for_timeout(600)
      assert await head() == 'deep'   # saved
      await pg.locator('details.fine > summary', has_text='Fine-tune').click()
      await pg.locator('.head-pick', has_text='Bright').click(); await pg.wait_for_timeout(200)
      assert await head() == 'bright'
    await step('pick a look, dark mode and accent; they stick after reload', looks())

    async def tab_photos():
      await pg.goto(BASE + '#/settings/look')
      base = await pg.evaluate("fetch('photos/tree-s.webp').then(r => r.arrayBuffer()).then(b => [...new Uint8Array(b)])")
      photo = lambda: pg.evaluate("document.querySelector('.hero-photo img, .cal-photo img')?.src ?? ''")
      async def see(tab):
        await pg.goto(BASE + '#/' + tab); await pg.wait_for_timeout(500); return await photo()
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(500)
      await pg.locator('details.fine > summary', has_text='Header photo').click()
      tab = lambda n: pg.locator('.photo-tab', has_text=n)
      await tab('Grades').click()
      await pg.locator('input[type=file][accept="image/*"]').set_input_files({'name': 'mine.webp', 'mimeType': 'image/webp', 'buffer': bytes(base)})
      await expect(pg.locator('.photo-pick[aria-label="mine"]')).to_have_attribute('aria-pressed', 'true')
      await tab('Calendar').click(); await pg.locator('.photo-pick[aria-label="Meadow"]').click(); await pg.wait_for_timeout(300)
      assert (await see('grades')).startswith('data:image/')
      assert 'meadow' in await see('calendar')
      assert 'building-exterior' in await see('')   # a tab with no pick keeps its own
      # One photo for all tabs replaces the picks, and Undo brings them back.
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(400)
      await pg.locator('details.fine > summary', has_text='Header photo').click()
      await tab('All tabs').click(); await pg.locator('.photo-pick[aria-label="Canopy"]').click(); await pg.wait_for_timeout(200)
      assert 'angular-roof' in await photo()
      await pg.locator('.toast button', has_text='Undo').click(); await pg.wait_for_timeout(300)
      assert 'meadow' in await see('calendar')
      # Removing the photo puts its tab back.
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(400)
      await pg.locator('details.fine > summary', has_text='Header photo').click()
      await pg.locator('.photo-wrap').last.hover(); await pg.locator('.photo-x[aria-label="Remove mine"]').click()
      await pg.locator('.modal button', has_text='Remove').click(); await pg.wait_for_timeout(300)
      assert 'art-gallery' in await see('grades')
      await pg.reload(); await pg.wait_for_timeout(600)
      assert 'meadow' in await see('calendar')   # saved
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(300)
      await pg.locator('details.fine > summary', has_text='Header photo').click()
      await pg.locator('.photo-pick', has_text='One per tab').click(); await pg.wait_for_timeout(200)
    await step('a different header photo on each tab', tab_photos())

    async def coursedocs():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(400)
      await pg.locator('.class-row', has_text='US History').click(); await pg.wait_for_timeout(800)
      await expect(pg.locator('.docs-line')).to_contain_text('From Course Expectations')   # set up by itself
      await pg.locator('.docs-line').click(); await pg.locator('.fix-row', has_text='Use a different document').click()
      await expect(pg.locator('.modal .cd-list li', has_text='Unit 6 Syllabus')).to_contain_text('7 assignments')
      await pg.locator('.modal button', has_text='Allow Inklein to read class documents').click()   # Docs access, granted once
      await expect(pg.locator('.modal button', has_text='Allow Inklein to read class documents')).to_have_count(0)
      # Last resort: a document the class never posted.
      await pg.locator('.modal input[type=url]').fill('https://docs.google.com/document/d/abcdefghijklmnopqrstuvwxyz123/edit')
      await pg.locator('.modal .cd-link button').click()
      await expect(pg.locator('.modal [role=status]')).to_contain_text('added 2 assignments')
      await expect(pg.locator('.modal .cd-list li', has_text='Unit 3 Syllabus')).to_be_visible()
      await pg.locator('.modal-foot button', has_text='Done').click()
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(400)
      await pg.locator('.class-row', has_text='Algebra II').click(); await pg.wait_for_timeout(800)
      await pg.locator('.docs-line').click(); await pg.locator('.fix-row', has_text='Use a different document').click()
      await expect(pg.locator('.modal .cd-list li', has_text='Algebra II, Spring 2026.docx')).to_contain_text('Upload a copy')
      await pg.locator('.modal-foot button', has_text='Done').click()
    await step('course documents: grading and homework found by themselves; add one Inklein missed', coursedocs())

    async def sheet():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(400)
      await pg.locator('.class-row', has_text='Spanish II').click(); await pg.wait_for_timeout(800)
      await pg.locator('button', has_text='Fix a grade').click()
      # Nothing to press: a linked gradebook is read on its own, right away and on every sync.
      await pg.locator('.fix-row', has_text="my teacher's gradebook").click()
      await expect(pg.locator('.fix-said')).to_contain_text('reads it again on every sync')
      await pg.keyboard.press('Escape')
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      await pg.locator('button.updated').click(); await pg.wait_for_timeout(1500)
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(400)
      await pg.locator('.class-row', has_text='Spanish II').click(); await pg.wait_for_timeout(800)
      await expect(pg.locator('.docs-line')).to_contain_text('gradebook read')
    await step("the teacher's Google Sheet is read on every sync, with no button", sheet())

    async def admin():
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(300)
      await pg.locator('nav a', has_text='Admin').click(); await pg.wait_for_timeout(600)
      await expect(pg.locator('.stats')).to_contain_text('accounts')
      await expect(pg.locator('.tbl')).to_contain_text('jordan@example.com')
      await pg.locator('.admin-tabs button', has_text='Settings').click()
      await pg.locator('[aria-label="Banner"]').click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.maint')).to_be_visible()
      await pg.locator('[aria-label="Banner"]').click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.maint')).to_have_count(0)
    await step('admin: accounts, settings, maintenance banner', admin())

    async def report():
      await pg.goto(BASE + '&admin#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('[aria-label="Help and tips"]').click()
      await expect(pg.locator('.menu a', has_text='Email support')).to_have_attribute('href', re.compile('^mailto:support@inklein.app'))
      await pg.locator('.menu button', has_text='Report a problem').click()
      send = pg.locator('.modal button', has_text='Send')
      await expect(send).to_be_disabled()
      await expect(pg.locator('.modal textarea')).to_be_focused()
      await pg.locator('.modal textarea').fill('My Biology grade is off by a point')
      await send.click()
      await expect(pg.locator('.toast', has_text='Sent')).to_be_visible()
      await pg.evaluate("location.hash = '/admin/reports'"); await pg.wait_for_timeout(500)
      row = pg.locator('.report', has_text='off by a point')
      await expect(row).to_contain_text('on grades')
      await row.locator('button', has_text='Resolve').click()
      await expect(row).to_have_count(0)
    await step('report a problem, read it in admin, resolve it', report())

    async def dept_standards():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Biology').click(); await pg.wait_for_timeout(500)
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='the total is wrong').click(); await pg.locator('.fix-row', has_text='Set it yourself').click()
      await pg.get_by_role('radio', name='Standards-based').click()
      await expect(pg.get_by_role('heading', name='Use the Biology department system?')).to_be_visible()
      await expect(pg.locator('.dept-stds')).to_contain_text('Data Analysis')
      await pg.get_by_role('button', name='Use it').click(); await pg.wait_for_timeout(300)
      # It's a type of standards-based grading, not its own method.
      await expect(pg.get_by_role('radio', name='Standards-based')).to_have_attribute('aria-checked', 'true')
      await expect(pg.get_by_role('group', name='Type of standards-based').get_by_role('button', name='Biology dept.')).to_have_attribute('aria-pressed', 'true')
      await expect(pg.get_by_role('radio', name='Department standards')).to_have_count(0)
      await pg.get_by_role('button', name='Done').click(); await pg.wait_for_timeout(400)
      await expect(pg.locator('.std')).to_have_count(4)
      await pg.locator('.section-head').get_by_role('button', name='Add scores').click()
      await pg.locator('.modal select').first.select_option(label='Unit 3 Test')
      await pg.locator('.modal').get_by_role('group', name='Collaboration', exact=True).get_by_role('button', name='4').click()
      await pg.locator('.modal').get_by_role('group', name='Investigation', exact=True).get_by_role('button', name='3').click()
      await pg.get_by_role('button', name=re.compile(r'^Save 2')).click(); await pg.wait_for_timeout(400)
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 1: Collaboration$'))).locator('.std-list')).to_contain_text('Unit 3 Test')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 3: Investigation$'))).locator('.lv.big')).to_have_text('3')
      await expect(pg.locator('h2', has_text='Every grade')).to_have_count(0)
      # Chemistry already uses it: four standards, each with what falls under it.
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Chemistry').click(); await pg.wait_for_timeout(500)
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 4: Data Analysis$'))).locator('.std-list:not(.std-next) li')).to_have_count(5)
      # A title's standard numbers place it: "[3.4, 4.3]" counts for Investigation and Data Analysis; "[2.1]" waits under Problem Solving until it's graded.
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 3: Investigation$'))).locator('.std-list')).to_contain_text('Molar mass lab [3.4, 4.3]')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.std-next')).to_contain_text('Model and explanation [2.1]')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.std-head small')).to_contain_text('1 coming')
      # Skill numbers on every standard, each score's code beside it, and a tie (multi-mode) shown as a tie with a labeled guess.
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 3: Investigation$'))).locator('li', has_text='Molar mass lab').locator('.std-code')).to_have_text('3.4')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.lv.big')).to_have_text('3 or 4')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.std-tie')).to_contain_text('A guess, not a grade')
      await expect(pg.locator('.sk-lv', has_text='Skill 2 · Problem Solving')).to_contain_text('3 or 4')
      # Its grade reads as a level, out of 4, not a percentage.
      await pg.locator('.std-list button', has_text='Molar mass lab').first.dispatch_event('click'); await pg.wait_for_timeout(500)
      await expect(pg.locator('.grade-now')).to_contain_text('4/4: 4, Exceeds')
      await expect(pg.locator('.sk-for')).to_have_text('Investigation · Data Analysis')
      # Its standards are right there in the panel: pick another and it counts there too; "Use its name" goes back.
      await expect(pg.locator('.std-pick .chip[aria-pressed="true"]')).to_have_count(2)
      await pg.locator('.std-pick .chip', has_text='Problem Solving').click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.sk-for')).to_have_text('Problem Solving · Investigation · Data Analysis')
      await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.std-list:not(.std-next)')).to_contain_text('Molar mass lab')
      await expect(pg.locator('.std-move')).to_have_count(0)
      # Work that won't be graded comes off the standards in one tap.
      await pg.get_by_role('button', name="Model and explanation [2.1] doesn't count").click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.std-next', has_text='Model and explanation')).to_have_count(0)
      await pg.locator('.std-list button', has_text='Molar mass lab').first.dispatch_event('click'); await pg.wait_for_timeout(500)
      await pg.locator('.std-pick button', has_text='Use its name').click(); await pg.wait_for_timeout(300)
      await expect(pg.locator('.sk-for')).to_have_text('Investigation · Data Analysis')
      await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
      # Work Classroom scored out of 4 counts as standards scores; every assignment is listed with its standard.
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 4: Data Analysis$'))).locator('.std-list')).to_contain_text('Graphing gas laws')
      await expect(pg.locator('h2', has_text='Every assignment')).to_be_visible()
      await pg.get_by_role('combobox', name='Standard for Ionic bonding').select_option('Problem Solving')
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Skill 2: Problem Solving$'))).locator('.std-list:not(.std-next)')).to_contain_text('Ionic bonding')
      await expect(pg.locator('.big-grade .letter')).to_have_text('A')
      # Spanish (summative/formative) lists the work under each kind.
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Spanish II').click(); await pg.wait_for_timeout(500)
      await expect(pg.locator('.std').filter(has=pg.locator('.std-head b', has_text=re.compile(r'^Summative$')))).to_contain_text('Unidad 3: examen')
      # Its category is picked in the panel, no need to open "Change the grade".
      await pg.locator('.std-list button', has_text='Unidad 3: examen').first.dispatch_event('click'); await pg.wait_for_timeout(500)
      await expect(pg.locator('.counts-under').get_by_role('combobox', name='Category')).to_be_visible()
      await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
    await step('department standards: recommended popup, add scores, standards cards', dept_standards())

    async def standards_periods():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Chemistry').click(); await pg.wait_for_timeout(500)
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='the total is wrong').click(); await pg.locator('.fix-row', has_text='Set it yourself').click()
      m = pg.locator('.modal')
      await m.locator('.pe select').select_option('semesters-quarters')
      await m.get_by_role('button', name='Each on its own').click()
      for q, w in (('1', '45'), ('2', '55')):
        box = m.locator(f'input[aria-label="Quarter {q} weight percent"]'); await box.fill(w); await box.press('Tab')
      for q, (a, z) in {'1': ('2026-09-09', '2026-11-06'), '2': ('2026-11-09', '2027-01-29'), '3': ('2027-02-01', '2027-04-09'), '4': ('2027-04-12', '2027-06-11')}.items():
        await m.locator(f'input[aria-label="Quarter {q} starts"]').fill(a); await m.locator(f'input[aria-label="Quarter {q} ends"]').fill(z)
      await expect(m.locator('input[aria-label="Quarter 2 weight percent"]')).to_have_value('55')
      await pg.get_by_role('button', name='Done').click(); await pg.wait_for_timeout(400)
      await expect(pg.locator('.gh-period')).to_have_text('Semester 1')     # graded on standards per quarter, Q1 45% + Q2 55%
      await expect(pg.locator('.std')).to_have_count(4)
    await step('standards class with semesters made of quarters (Q1 45%, Q2 55%)', standards_periods())

    async def standards_whatif():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Chemistry').click(); await pg.wait_for_timeout(2500)   # earlier saves land first
      before = await pg.locator('.big-grade').inner_text()
      w = pg.locator('.whatif')
      await w.get_by_role('group', name='What if Problem Solving').get_by_role('button', name='1', exact=True).click()
      await expect(w.locator('.wi-result')).to_contain_text('would be')
      after = await pg.locator('.big-grade').inner_text()
      assert after == before, f'what-if must never change the real grade: {before!r} -> {after!r}'
      # Graded quarter by quarter, so it asks which quarter, starting on the current one; the semester follows.
      ask = w.get_by_role('group', name='Which quarter does it count in?')
      await expect(ask.get_by_role('button', name='Quarter 2')).to_have_attribute('aria-pressed', 'true')
      in_q2 = await w.locator('.wi-result').inner_text()
      await ask.get_by_role('button', name='Quarter 1').click()
      await expect(w.locator('.wi-also')).to_contain_text('Quarter 1')
      await expect(w.locator('.wi-result')).to_contain_text('Semester 1 grade would be')
      assert await w.locator('.wi-result').inner_text() != in_q2
      await w.get_by_role('button', name='Clear').click()
      await expect(w.locator('.wi-result')).to_contain_text('Nothing here is saved')
    await step('what-if in a standards class: made-up scores, real grade untouched', standards_whatif())

    async def settings_simple():
      m = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
      mp = await m.new_page(); await mp.goto(BASE + '#/settings'); await mp.wait_for_timeout(600)
      nav = mp.locator('.settings nav')
      await expect(nav.locator('a', has_text='Classes')).to_contain_text('7 shown')   # a phone opens on the list, with what each is set to
      await expect(mp.locator('.theme-card').first).to_be_hidden()
      await nav.locator('a', has_text='Classes').click(); await mp.wait_for_timeout(300)
      await expect(nav).to_be_hidden()
      row = mp.locator('.cls-set', has_text='Studio Art')
      await expect(mp.get_by_label('Name for Studio Art')).to_have_count(0)            # one line until it's opened
      await row.locator('.cls-main').click()
      name = mp.get_by_label('Name for Studio Art'); await name.fill('Art'); await name.press('Tab')
      await expect(mp.locator('.cls-main b', has_text=re.compile('^Art$'))).to_be_visible()
      await mp.get_by_role('switch', name='Show Art').click()
      await mp.locator('.set-back a').click()
      await expect(nav.locator('a', has_text='Classes')).to_contain_text('6 shown, 1 hidden')
      await nav.locator('a', has_text='Study hours').click()
      await mp.get_by_label("Change Monday's hours").click()
      end = mp.get_by_label('Monday end'); await end.fill('20:30'); await end.press('Tab')
      await mp.get_by_label("Change Tuesday's hours").click()                          # one day open at a time
      await expect(mp.get_by_label("Change Monday's hours")).to_contain_text('3:30 PM to 8:30 PM')
      await m.close()
    await step('settings: a list on a phone, one line per class, study hours open when tapped', settings_simple())

    async def school_periods():
      await pg.goto(BASE + '#/settings/classes'); await pg.wait_for_timeout(600)
      card = pg.locator('.card', has=pg.locator('h3', has_text='Grading periods'))
      await card.locator('select[aria-label="Grading periods"]').select_option('semesters-quarters')
      await card.get_by_role('button', name='Each on its own').click()
      box = card.locator('input[aria-label="Quarter 1 weight percent"]'); await box.fill('40'); await box.press('Tab')
      box = card.locator('input[aria-label="Quarter 2 weight percent"]'); await box.fill('60'); await box.press('Tab')
      for q, (a, z) in {'1': ('2026-09-09', '2026-11-06'), '2': ('2026-11-09', '2027-01-29'), '3': ('2027-02-01', '2027-04-09'), '4': ('2027-04-12', '2027-06-11')}.items():
        await card.locator(f'input[aria-label="Quarter {q} starts"]').fill(a); await card.locator(f'input[aria-label="Quarter {q} ends"]').fill(z)
      await card.locator('.pe-title').first.fill('Fall semester'); await card.locator('.pe-title').first.press('Tab')
      await pg.wait_for_timeout(2500)
      await expect(card.locator('.row', has_text='Quarter 1')).to_have_count(0)      # dates went into the school's list once, not as "other dates"
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(600)
      await expect(pg.locator('.class-row', has_text='US History')).to_contain_text('Fall semester')   # every class uses the school's periods
      await expect(pg.locator('.class-row', has_text='Chemistry')).to_contain_text('Semester 1')       # ...except one with its own
      await pg.locator('.class-row', has_text='US History').click(); await pg.wait_for_timeout(500)
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='the total is wrong').click(); await pg.locator('.fix-row', has_text='Set it yourself').click()
      m = pg.locator('.modal')
      await expect(m.locator('select[aria-label="Grading periods"]')).to_have_value('school')
      await m.get_by_role('button', name='Change them for this class only').click()
      await m.locator('select[aria-label="Grading periods"]').select_option('none')
      await pg.get_by_role('button', name='Done').click(); await pg.wait_for_timeout(1500)
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(600)
      await expect(pg.locator('.class-row', has_text='US History')).not_to_contain_text('Fall semester')   # this class opted out
    await step('school-wide grading periods in Settings; a class can opt out', school_periods())

    async def whatif_periods():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Algebra II').click(); await pg.wait_for_timeout(2500)   # the grade counts up first
      before = await pg.locator('.big-grade').inner_text()
      w = pg.locator('.whatif'); ask = w.get_by_role('group', name='Which quarter does it count in?')
      await expect(ask.get_by_role('button')).to_have_count(4)
      await expect(ask.get_by_role('button', name='Quarter 2')).to_have_attribute('aria-pressed', 'true')
      await expect(w.get_by_role('group', name='What to try')).to_have_count(1)
      # Nothing is due in quarter 3 yet: only a made-up score, and the grade is the spring semester's, not the fall's.
      await ask.get_by_role('button', name='Quarter 3').click()
      await expect(w.get_by_role('group', name='What to try')).to_have_count(0)
      await w.locator('.wi input[type=number]').fill('25'); await pg.wait_for_timeout(200)
      await expect(w.locator('.wi-result')).to_contain_text('Semester 2 grade would be A 100%')
      await expect(w.locator('.wi-also')).to_contain_text('Year')
      assert await pg.locator('.big-grade').inner_text() == before
      # A class graded over the whole year has nothing to ask.
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='US History').click(); await pg.wait_for_timeout(500)
      await expect(pg.locator('.whatif')).to_have_count(1)
      await expect(pg.locator('.wi-period')).to_have_count(0)
    await step('what-if asks which quarter, by how the class is graded', whatif_periods())

    async def edit_added_grade():
      await pg.goto(BASE + '#/grades'); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Algebra II').click(); await pg.wait_for_timeout(500)
      await pg.locator('button', has_text='Fix a grade').click()
      await pg.locator('.fix-row', has_text='A grade is missing').click(); await pg.locator('.fix-row', has_text='Add one grade').click()
      m = pg.locator('.modal')
      await m.locator('input[placeholder="Quiz 4"]').fill('Quiz 9')
      await m.locator('input.num').nth(0).fill('17'); await m.locator('input.num').nth(1).fill('20')
      await m.get_by_role('button', name='Add').click(); await pg.wait_for_timeout(600)
      await pg.locator('td', has_text='Quiz 9').click()
      panel = pg.locator('.panel')
      await expect(panel.locator('h3', has_text='Details')).to_be_visible()
      await expect(panel.locator('h3', has_text='Plan')).to_have_count(0)                  # a grade entry, not a task
      t = panel.locator('input[aria-label="Assignment name"]'); await t.fill('Quiz 9: polynomials'); await t.press('Tab')
      await panel.locator('input[aria-label="Due date"]').fill('2026-11-20')
      e = panel.locator('input[aria-label="Points earned"]'); await e.fill('19'); await e.press('Enter')
      await pg.wait_for_timeout(600)
      await pg.get_by_role('button', name='Close').first.click()
      await expect(pg.locator('tr', has_text='Quiz 9: polynomials')).to_contain_text('19/20')
    await step('a grade you added: rename it, change its date and score', edit_added_grade())

    async def seven_day_repeat():
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(500)
      assert await pg.locator('.cal-day-n').count() == 5   # the school's day numbers sit under the dates
      await pg.locator('.cal-new').click(); await pg.locator('.menu').get_by_text('Study time or event').click()
      await pg.get_by_text('Event', exact=True).first.click(); await pg.get_by_placeholder('Soccer practice').fill('Lab block')
      await pg.locator('.modal summary', has_text='Repeat or invite').click()
      await pg.get_by_text('7-day', exact=True).click(); await pg.locator('.daybtn.on').click()
      for n in (2, 5): await pg.get_by_label(f'Day {n}', exact=True).click()
      await pg.locator('.btn.primary', has_text='Add').last.click(); await pg.wait_for_timeout(400)
      await pg.get_by_label('Next week').click(); await pg.wait_for_timeout(300)
      heads = await pg.locator('.cal-dh:not(:first-child)').all_inner_texts()
      cols = pg.locator('.cal-col')
      for i, h in enumerate(heads):
        want = 1 if re.search(r'Day (2|5)$', h) else 0
        await expect(cols.nth(i).locator('.ev.own', has_text='Lab block')).to_have_count(want)
    await step('an event repeats on days of the 7-day schedule', seven_day_repeat())

    async def undo_elsewhere():
      # A grade: the score, the class grade and who it belongs to all go back, with the panel still open.
      await pg.goto(BASE + '#/grades'); await pg.reload(); await pg.wait_for_timeout(500)
      await pg.locator('.class-row', has_text='Biology').click(); await pg.wait_for_timeout(1200)
      pc = await pg.locator('.grade-hero .pc').inner_text()
      row = pg.locator('tr', has_text='Unit 4 Test'); await row.click()
      earned = pg.locator('.panel input[aria-label="Points earned"]'); was = await earned.input_value()
      await earned.fill('51'); await earned.press('Enter'); await pg.wait_for_timeout(300)
      assert await pg.locator('.grade-hero .pc').inner_text() != pc
      await earned.blur(); await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(400)
      await expect(pg.locator('.grade-hero .pc')).to_have_text(pc)
      await expect(earned).to_have_value(was)
      await expect(row.locator('.badge', has_text='yours')).to_have_count(0)
      # A repeating event goes in one press; removing one study block and undoing brings it back.
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(500)
      n0 = await pg.locator('.ev.own').count()
      await pg.locator('.cal-new').click(); await pg.locator('.menu').get_by_text('Study time or event').click()
      await pg.get_by_text('Event', exact=True).first.click(); await pg.get_by_placeholder('Soccer practice').fill('Undo me')
      await pg.locator('.modal summary', has_text='Repeat or invite').click()
      await pg.get_by_text('Biweekly').click()
      await pg.locator('.btn.primary', has_text='Add').last.click(); await pg.wait_for_timeout(500)
      mine = pg.locator('.ev.own', has_text='Undo me')
      await expect(mine).to_have_count(1)
      await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(500)
      await expect(mine).to_have_count(0); assert await pg.locator('.ev.own').count() == n0
    await step('undo a grade and a repeating event with the keyboard', undo_elsewhere())

    async def every_other_cycle():
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(500)
      await pg.locator('.cal-new').click(); await pg.locator('.menu').get_by_text('Study time or event').click()
      await pg.get_by_text('Event', exact=True).first.click(); await pg.get_by_placeholder('Soccer practice').fill('Lab block')
      await pg.locator('.modal summary', has_text='Repeat or invite').click()
      await pg.get_by_text('7-day', exact=True).click(); await pg.locator('.daybtn.on').click()
      await pg.get_by_label('Day 5', exact=True).click(); await pg.locator('.repeat-opts select').first.select_option('2')
      await expect(pg.locator('.repeat-opts')).to_contain_text('of every other cycle')
      await pg.locator('.btn.primary', has_text='Add').last.click(); await pg.wait_for_timeout(400)
      seen = []
      for _ in range(7):
        heads, cols = await pg.locator('.cal-dh:not(:first-child)').all_inner_texts(), pg.locator('.cal-col')
        for i, h in enumerate(heads):
          n = await cols.nth(i).locator('.ev.own', has_text='Lab block').count()
          if re.search(r'Day 5$', h): seen.append(n)
          else: assert n == 0, h
        await pg.get_by_label('Next week').click(); await pg.wait_for_timeout(250)
      on = seen[seen.index(1):]
      assert len(on) >= 3 and all(n == (i + 1) % 2 for i, n in enumerate(on)), seen
    await step('an event on every other cycle of the 7-day schedule', every_other_cycle())

    async def biweekly_invite():
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(500)
      await pg.locator('.cal-new').click(); await pg.locator('.menu').get_by_text('Study time or event').click()
      await pg.get_by_text('Event', exact=True).first.click(); await pg.get_by_placeholder('Soccer practice').fill('Study group')
      await pg.locator('.modal summary', has_text='Repeat or invite').click()
      await pg.get_by_text('Biweekly').click()
      box = pg.get_by_label('Email to invite')
      await box.fill('sam@school'); await box.press('Enter')
      await expect(pg.locator('.modal-foot .btn.primary')).to_be_disabled()   # not a whole address yet
      await box.fill('Sam@school.edu, lee@school.edu'); await box.press('Enter')
      await expect(pg.locator('.guest')).to_have_count(2)
      await pg.get_by_text('Add and invite').click()
      await expect(pg.locator('.toast')).to_contain_text('Invitation sent')
      seen = []
      for _ in range(4):
        seen.append(await pg.locator('.ev.own', has_text='Study group').count())
        await pg.get_by_label('Next week').click(); await pg.wait_for_timeout(250)
      assert seen == [1, 0, 1, 0], seen
    await step('a biweekly event with people invited', biweekly_invite())

    async def calendar_todo():
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(600)
      w = lambda: pg.locator('.cal-body .cal').evaluate('e => e.getBoundingClientRect().width')
      full = await w(); assert full > 1350, full   # edge to edge
      await expect(pg.locator('.cal-side')).to_be_hidden()
      left = int(await pg.locator('.cal-todo i').inner_text())
      await pg.locator('.cal-todo').click(); await pg.wait_for_timeout(700)
      assert await w() < full - 250   # the week makes room for the list
      await pg.locator('.cal-list .due-chip', has_text='Read Act III').locator('.mini-check').click()
      await expect(pg.locator('.cal-todo i')).to_have_text(str(left - 1))
      await pg.locator('.cal-list .cal-done-n').click()
      await pg.locator('.cal-list .due-chip.done', has_text='Read Act III').locator('.mini-check').click()
      await expect(pg.locator('.cal-todo i')).to_have_text(str(left))
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(300); await pg.goto(BASE + '#/calendar'); await pg.wait_for_timeout(300)
      await expect(pg.locator('.cal-side')).to_be_visible()   # it stays how you left it
      await pg.get_by_label('Hide the list').click()
      await expect(pg.locator('.cal-side')).to_be_hidden()
    await step('calendar: show the to-do list, check something off, hide it', calendar_todo())

    async def calendar_views():
      await pg.goto(BASE + '#/calendar'); await pg.reload(); await pg.wait_for_timeout(500)
      views = pg.locator('.cal-views')
      await views.get_by_text('Month', exact=True).click()
      n = await pg.locator('.mon-d').count(); assert n % 7 == 0 and n >= 28, n
      assert await pg.locator('.mon-d.today').count() == 1
      name = await pg.locator('.cal-bar h1').inner_text()
      await pg.get_by_label('Next month').click(); await pg.wait_for_timeout(200)
      assert await pg.locator('.cal-bar h1').inner_text() != name
      await pg.locator('.cal-bar').get_by_text('Today', exact=True).click()
      await pg.reload(); await pg.wait_for_timeout(500)   # the view is remembered
      await pg.locator('.mon-d.today .mon-n').click()   # a date opens that day
      await expect(pg.locator('.cal-col')).to_have_count(1)
      await pg.get_by_label('Next day').click(); await pg.wait_for_timeout(200)
      assert await pg.locator('.cal-dh.today[aria-pressed="true"]').count() == 0
      await expect(views.get_by_text('2 weeks', exact=True)).to_have_count(0)   # kept under Plan, out of the way until it's used
      await pg.locator('.cal-plan').click(); await pg.locator('.menu').get_by_text('See two weeks').click()
      await expect(pg.locator('.mon-d')).to_have_count(14)
      await views.get_by_text('Week', exact=True).click()
      await expect(pg.locator('.cal-col')).to_have_count(7)
    await step('calendar: day, week and month views', calendar_views())

    async def phone_link_and_calendar():
      m = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
      mp = await m.new_page(); await mp.goto(BASE + '#/'); await mp.wait_for_timeout(500)
      row = mp.locator('.task', has_text='Read Act III')
      assert (await row.bounding_box())['height'] < 70, 'a phone shows one thin row per task'
      await expect(row.locator('a', has_text='Classroom')).to_be_hidden()
      await expect(row.locator('.t-stats .stat').nth(1)).to_be_hidden()
      await row.locator('.t-body').tap()   # Classroom is one tap away, on the assignment
      await expect(mp.locator('.panel a', has_text='Open in Classroom')).to_be_visible()
      await mp.locator('.panel button[aria-label=Close]').tap(); await mp.wait_for_timeout(300)
      await mp.goto(BASE + '#/calendar'); await mp.wait_for_timeout(1200)
      assert await mp.locator('.cal-col').count() == 3, 'a phone shows three days'
      await mp.locator('.cal-plan').click(); await mp.locator('.menu').get_by_text('See two weeks').click(); await mp.wait_for_timeout(300)
      assert await mp.locator('.mon.list .mon-d').count() == 14
      wide = await mp.evaluate('document.documentElement.scrollWidth'); assert wide == 390, wide
      await mp.locator('.cal-views').get_by_text('3 days').click(); await mp.wait_for_timeout(300)
      inner = await mp.evaluate("getComputedStyle(document.querySelector('.cal-scroll')).overflowY")
      assert inner == 'visible', 'calendar should scroll with the page, got ' + inner
      await m.close()
    await step('phone: thin rows, Classroom one tap away; calendar scrolls with the page', phone_link_and_calendar())

    async def notes_flow():
      await pg.goto(BASE + '#/notes'); await pg.wait_for_timeout(500)
      await pg.locator('.notes-tools .btn', has_text='New note').click()
      await pg.locator('.note-ed-title').fill('Field trip')
      await pg.locator('.note-ed-body').fill('Permission slip due Friday')
      await pg.wait_for_timeout(900)
      await expect(pg.locator('.panel-head')).to_contain_text('Saved')
      await pg.locator('.sw[aria-label=Green]').click()
      await pg.locator('.panel button[aria-label=Close]').click()
      card = pg.locator('.note-card', has_text='Field trip')
      await expect(card).to_have_class(re.compile('tinted'))
      await pg.locator('.notes-search input').fill('permission')
      await expect(pg.locator('.note-card')).to_have_count(1)
      await pg.locator('.notes-search input').fill('')
      await card.locator('.note-more').click()
      await pg.locator('.menu button', has_text='Delete').click()
      await expect(pg.locator('.note-card', has_text='Field trip')).to_have_count(0)
      await pg.locator('.toast button', has_text='Undo').click()
      await expect(pg.locator('.note-card', has_text='Field trip')).to_have_count(1)
    await step('notes: write one, it saves as you type, color, search, delete and undo', notes_flow())

    async def folders_flow():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      # A folder shows on Today even when only one of its parts falls on a day.
      await expect(pg.locator('.task.folder', has_text='Gilded Age DBQ').first).to_be_visible()
      await pg.goto(BASE + '#/notes'); await pg.wait_for_timeout(400)
      await pg.locator('.side-item.add').click()
      await pg.locator('.modal input').first.fill('Science fair')
      await pg.locator('.modal input[type=checkbox]').first.check()
      await pg.locator('.modal-foot button', has_text='Make folder').click(); await pg.wait_for_timeout(400)
      link = pg.locator('.side-item', has_text='Science fair')
      await expect(link).to_be_visible()
      await link.click(); await pg.wait_for_timeout(400)
      await expect(pg.locator('.hero h1')).to_have_text('Science fair')
      await expect(pg.locator('.folder-tasks .task')).to_have_count(1)
      await pg.locator('.notes-tools .btn', has_text='New note').click()
      await pg.locator('.note-ed-title').fill('Hypothesis'); await pg.wait_for_timeout(900)
      await pg.locator('.panel button[aria-label=Close]').click()
      await expect(pg.locator('.note-card', has_text='Hypothesis')).to_be_visible()
      # Still there after leaving and coming back.
      await pg.goto(BASE + '#/calendar'); await pg.wait_for_timeout(300)
      await pg.goto(BASE + '#/notes'); await pg.wait_for_timeout(300)
      await expect(pg.locator('.side-item', has_text='Science fair')).to_be_visible()
    await step('folders: make one, find it in Notes with its tasks and notes, still there after navigating', folders_flow())

    async def done_today():
      await pg.goto(BASE + '#/'); await pg.wait_for_timeout(500)
      row = pg.locator('.day.today .task', has_text='Read Act III')
      await row.locator('.check').click(); await pg.wait_for_timeout(900)
      fold = pg.locator('.done-today')
      await expect(fold).to_have_class(re.compile('shut'))
      await expect(fold.locator('.done-toggle')).to_contain_text('1 done today')
      await fold.locator('.done-toggle').click()
      await expect(fold.locator('.task', has_text='Read Act III')).to_be_visible()
      await fold.locator('.task', has_text='Read Act III').locator('.check').click(); await pg.wait_for_timeout(400)
      await expect(pg.locator('.day.today .day-body > .task', has_text='Read Act III')).to_be_visible()
    await step('Today: finished tasks fold away and can be reopened', done_today())

    async def saved_looks():
      await pg.goto(BASE + '#/settings/look'); await pg.wait_for_timeout(500)
      await pg.locator('details.fine > summary', has_text='Saved looks').click()
      await pg.locator('.saved-look.add').click()
      await pg.locator('.modal input').fill('Glass night'); await pg.locator('.modal button', has_text='Save').click()
      await pg.locator('.theme-card', has_text='Data').click(); await pg.wait_for_timeout(300)
      assert await pg.evaluate('document.documentElement.dataset.look') == 'data'
      await pg.locator('.saved-look .sl-main', has_text='Glass night').click(); await pg.wait_for_timeout(300)
      assert await pg.evaluate('document.documentElement.dataset.look') == 'bold'
      await pg.reload(); await pg.wait_for_timeout(600)
      await expect(pg.locator('.saved-look', has_text='Glass night')).to_have_attribute('aria-current', 'true')
    await step('saved looks: save, switch away, switch back, survives a reload', saved_looks())

    async def onboarding():
      o = await ctx.new_page()
      await o.goto(BASE + '&empty#/'); await o.wait_for_timeout(500)
      await o.locator('button', has_text='Continue').click()
      await expect(o.locator('.perms')).to_contain_text('Writes only to a new')   # what each permission does, before Google asks
      await o.locator('button', has_text='Connect Google').click(); await o.wait_for_timeout(800)
      await expect(o.locator('h1', has_text=re.compile("Almost there|Everything's in"))).to_be_visible(timeout=12000)
      await expect(o.locator('.onb-step')).to_contain_text('Class times from your calendar')
      # A class turned off here stays off through the reloads that follow, and is gone from Grades.
      counted = o.locator('.imp li', has_text='Classes').locator('.count'); n = int(await counted.inner_text())
      off = o.locator('.imp-classes > div', has_text='US History')
      await off.get_by_role('switch').click(); await o.wait_for_timeout(2500)
      await expect(off).to_contain_text('Not shown'); await expect(counted).to_have_text(str(n - 1))
      await o.locator('button.primary', has_text='Continue').click()
      # Where work shows up: the due day is already picked.
      ask = o.get_by_role('group', name='Where should an assignment show up?')
      await expect(ask.locator('[aria-pressed=true]')).to_contain_text("On the day it's due")
      # The graduation year is already filled in from the classes (English 10), and the list starts at this year's seniors.
      year = o.get_by_label('Graduation year')
      await expect(year.locator('option:checked')).to_contain_text('Sophomore')
      await expect(year.locator('option').first).to_contain_text('Senior')
      await o.locator('button', has_text='Show me around').click(); await o.wait_for_timeout(1600)
      await expect(o.locator('.hero h1', has_text='Tuesday')).to_be_visible()
      tip = o.locator('.tour-tip')
      # Today's own tutorial, and nothing but Today's: it never leaves the page.
      await expect(tip).to_be_visible()
      await tip.locator('button', has_text='Next').click()
      await tip.locator('button', has_text='Back').click()
      total = await tip.locator('.tour-prog i').count(); assert 3 <= total <= 5, total
      for k in range(1, total):
        await tip.locator('button', has_text='Next').click()
        await expect(tip.locator('.tour-prog i.on')).to_have_count(k + 1)
        await expect(o.locator('.tour-spot')).to_be_visible()
        assert o.url.endswith('#/'), o.url
      await tip.locator('button', has_text='Done').click()
      await expect(tip).to_have_count(0)
      # Grades links straight to the class settings, where the class can be turned back on.
      await o.evaluate("location.hash = '#/grades'"); await expect(o.locator('.class-row')).to_have_count(n - 1)
      await o.locator('.hero a', has_text='Edit classes').click()
      sw = o.get_by_role('switch', name=re.compile('Show US History')); await expect(sw).to_have_attribute('aria-checked', 'false')
      await sw.click(); await o.locator('.hero button', has_text='Done').click()
      await expect(o.locator('.class-row')).to_have_count(n)
    await step('onboarding: about you, one Google connect for everything, what was found, then Today\'s tutorial, every step', onboarding())

    async def skip_tutorial():
      o = await ctx.new_page()
      await o.goto(BASE.replace('&notips', '') + '&empty#/'); await o.wait_for_timeout(500)
      await o.locator('button', has_text='Continue').click()
      await o.locator('button', has_text='Connect Google').click(); await o.wait_for_timeout(800)
      await expect(o.locator('h1', has_text=re.compile("Almost there|Everything's in"))).to_be_visible(timeout=12000)
      await o.locator('button.primary', has_text='Continue').click()
      await o.locator('button', has_text='Skip the tour').click(); await o.wait_for_timeout(2200)
      await expect(o.locator('.tour-tip')).to_have_count(0)
      for page in ['#/calendar', '#/grades', '#/insights', '#/']:
        await o.evaluate(f"location.hash = '{page}'"); await o.wait_for_timeout(1900)
        await expect(o.locator('.tour-tip')).to_have_count(0)
      await o.evaluate("localStorage.removeItem('inklein.mock.prefs')"); await o.close()
    await step('skipping the tour in setup turns every page tutorial off', skip_tutorial())

    async def page_tutorials():
      for size in [{'width': 1360, 'height': 900}, {'width': 390, 'height': 844}]:
        c = await b.new_context(viewport=size); q = await c.new_page(); tip = q.locator('.tour-tip')
        async def to(h): await q.evaluate(f"location.hash = '{h}'"); await q.wait_for_timeout(400)
        await q.goto(BASE.replace('&notips', '') + '#/')
        await q.wait_for_timeout(600)
        # Each page opens its own, by itself, once; every step points at something on that page.
        for h in ['/', '/calendar', '/grades', 'class', '/insights', '/settings', '/dashboard']:
          if h == 'class': h = (await q.locator('.class-row').first.get_attribute('href')).lstrip('#')
          await to(h); await expect(tip).to_be_visible(timeout=5000); url = q.url
          n = await tip.locator('.tour-prog i').count(); assert 1 <= n <= 5, (h, n)
          for k in range(n):
            await expect(tip.locator('.tour-prog i.on')).to_have_count(k + 1); await expect(q.locator('.tour-spot')).to_be_visible()
            await q.wait_for_timeout(500); bx = await tip.bounding_box()
            assert bx['x'] >= 0 and bx['y'] >= 0 and bx['x'] + bx['width'] <= size['width'] and bx['y'] + bx['height'] <= size['height'], (h, k, bx)
            await tip.locator('button.primary').click()
          await expect(tip).to_have_count(0); assert q.url == url, (url, q.url)
        await to('/calendar'); await q.wait_for_timeout(1900); await expect(tip).to_have_count(0)
        # The ? menu replays the open page's.
        await q.locator('[aria-label="Help and tips"]').click(); await q.locator('.menu button', has_text='Show me this page').click()
        await expect(tip).to_be_visible(); await q.keyboard.press('Escape'); await expect(tip).to_have_count(0)
        # Show them again; skipping one leaves the others; Turn all off ends them.
        await to('/settings/general'); await q.locator('button', has_text='Show them again').click()
        await to('/grades'); await expect(tip).to_be_visible(timeout=5000); await tip.locator('.tour-skip').click(); await expect(tip).to_have_count(0)
        await to('/insights'); await expect(tip).to_be_visible(timeout=5000); await tip.locator('.tour-skip').click()
        await q.locator('.toast button', has_text='Turn all off').last.click()
        await to('/'); await q.wait_for_timeout(1900); await expect(tip).to_have_count(0)
        # Leaving a page closes its tutorial, and it isn't counted as seen.
        await to('/settings/general'); await q.locator('button', has_text='Show them again').click()
        await to('/grades'); await expect(tip).to_be_visible(timeout=5000)
        await to('/settings/help'); await expect(tip).to_have_count(0)
        await to('/grades'); await expect(tip).to_contain_text("Every class's grade", timeout=5000)
        await c.close()
    await step('page tutorials: one per page, first open only, replay, skip one, turn all off', page_tutorials())

    async def guides():
      c = await b.new_context(viewport={'width': 390, 'height': 844}); q = await c.new_page(); line = q.locator('.recap-line', has_text='Not sure how something works?')
      # The line about guides waits for the tutorial and the recap's line, then goes for good once closed.
      await q.goto(BASE.replace('&notips', '') + '#/'); await expect(q.locator('.tour-tip')).to_be_visible(timeout=5000); await expect(line).to_have_count(0)
      while await q.locator('.tour-tip button', has_text='Next').count(): await q.locator('.tour-tip button.primary').click(); await q.wait_for_timeout(500)
      await expect(q.locator('.tour-tip a')).to_have_attribute('href', '/help/plan-your-work')
      await q.locator('.tour-tip button', has_text='Done').click()
      if await q.locator('[aria-label="Hide until next week"]').count(): await expect(line).to_have_count(0); await q.locator('[aria-label="Hide until next week"]').click()
      await expect(line).to_be_visible(); await line.locator('button').click(); await expect(line).to_have_count(0)
      # The ? menu offers the open page's guide first, and search finds one.
      await q.evaluate("location.hash = '/calendar'"); await q.wait_for_timeout(400)
      await q.locator('.tour-skip').click(timeout=5000)
      await q.locator('[aria-label="Help and tips"]').click()
      await expect(q.locator('.menu a').first).to_have_attribute('href', '/help/calendar'); await q.keyboard.press('Escape')
      await q.locator('[aria-label="Search"]').click(); await q.wait_for_timeout(300); await q.locator('.search-in input').fill('wrong grade')
      await expect(q.locator('.result', has_text='Fix a grade')).to_be_visible(); await c.close()
    await step('guides: a line on Today once, the page\'s own in the ? menu, and in search', guides())

    async def recap():
      await pg.goto(BASE + '#/'); await pg.reload(); await pg.wait_for_timeout(500)
      await pg.locator('.recap-line a[href$="/recap/play"]').click()
      await expect(pg.locator('.ws-body')).to_contain_text('week.')
      await pg.keyboard.press('ArrowRight'); await expect(pg.locator('.s-heat .ws-slam')).to_have_text(re.compile('^(Low|Mid|High)$'))
      for _ in range(9): await pg.keyboard.press('ArrowRight')
      await pg.locator('.s-end button', has_text='week').click(); await expect(pg.locator('.ws')).to_have_count(0)
      await expect(pg.locator('.recap-ahead')).to_contain_text('things due')
      n = await pg.locator('.recap-ahead .help').count(); await pg.locator('.recap-ahead .more-row').click()
      assert await pg.locator('.recap-ahead .help').count() > n
      when = pg.locator('.recap-when')
      await expect(when).to_contain_text('Last week'); await expect(pg.locator('.rm').first).to_be_visible()
      await when.locator('button').last.click(); await expect(when).to_contain_text('This week'); await expect(when.locator('button').last).to_be_disabled()
      await pg.locator('.recap-back .seg button', has_text='Month').click(); await expect(when).to_contain_text('November')
      await pg.locator('.recap-back .seg button', has_text='Year').click(); await expect(when).to_contain_text('This school year')
      await pg.locator('.rm:not(:disabled)').first.click(); await expect(pg.locator('.panel')).to_be_visible(); await pg.keyboard.press('Escape')
      await pg.evaluate("location.hash = '#/'"); await pg.wait_for_timeout(400)
      await expect(pg.locator('.week-line')).to_have_count(0)   # opened once: gone until next week
      await pg.evaluate("location.hash = '#/insights'"); await pg.locator('.recap-link').click(); await expect(pg.locator('.recap-back')).to_be_visible()
    await step('weekly recap: from Today, look back, then gone for the week', recap())

    async def phone():
      m = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
      await m.add_init_script(OPEN)
      mp = await m.new_page(); await mp.goto(BASE + '#/'); await mp.wait_for_timeout(500)
      row = mp.locator('.task', has_text='Problem set 9')
      await row.locator('.t-body').tap()
      await mp.locator('.panel .qa', has_text='Do tomorrow').tap(); await mp.wait_for_timeout(400)
      await mp.locator('.panel button[aria-label=Close]').tap(); await mp.wait_for_timeout(300)
      await expect(mp.locator('[data-drop="2026-12-02"] .task', has_text='Problem set 9')).to_be_visible()
      await m.close()
    await step('phone: tap a task, then Do tomorrow', phone())

    async def finger():
      m = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
      await m.add_init_script(OPEN)
      mp = await m.new_page(); await mp.goto(BASE + '#/'); await mp.wait_for_timeout(600)
      cdp = await m.new_cdp_session(mp)
      src = mp.locator('.task', has_text='Lab report')
      await src.scroll_into_view_if_needed()
      hb = await src.locator('[data-handle]').bounding_box()
      x, y0 = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
      await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y0}]})
      for k in range(1, 30):   # up to the top edge and hold: the list scrolls up to Today
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': max(40, y0 - 30 * k)}]})
        await mp.wait_for_timeout(40)
      await mp.wait_for_timeout(200)
      await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await mp.wait_for_timeout(500)
      await expect(mp.locator('[data-drop="2026-12-01"] .task', has_text='Lab report')).to_be_visible()
      await m.close()
    await step('phone: drag with a finger, the list scrolls along', finger())

    for n, r in results: print(('✓ ' if r == 'ok' else '✗ ') + n + ('' if r == 'ok' else '  ' + r))
    print('page errors:', errs[:5])
    await b.close()
    sys.exit(0 if all(r == 'ok' for _, r in results) and not errs else 1)

asyncio.run(main())
