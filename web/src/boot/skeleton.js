/**
 * The loading screen for someone already signed in: the page they're opening, drawn in grey, until their work arrives.
 * vite.config.ts puts this file inside index.html, so it runs before the app has downloaded. Plain JavaScript, nothing
 * imported. It uses the app's own classes for the frame (top bar, header, cards, tabs) so it follows every look.
 *
 * It only runs when `inklein.frame` is saved (see saveFrame in lib/frame.ts): the app writes it once it has opened, and
 * clears it at sign-out. Everyone else keeps the logo screen, because their next page is the home page or setup.
 */
(function () {
  var splash = document.getElementById('splash'), root = document.documentElement, frame = null;
  try { frame = JSON.parse(localStorage.getItem('inklein.frame') || 'null'); } catch (e) { /* storage may be off */ }
  if (!splash || !frame || !Array.isArray(frame.tabs)) return;
  var where = function () { return (location.hash.replace(/^#\/?/, '').split('?')[0] || '').split('/'); };
  if (/^(signin|desktop)$/.test(where()[0])) return;

  // The student's own color, corners, spacing and font, so nothing changes when the app takes over.
  if (frame.size) root.dataset.size = frame.size;
  Object.keys(frame.vars || {}).forEach(function (k) {
    if (/^--accent/.test(k) && frame.mode !== root.dataset.mode) return;   // mixed for the other mode; the app sets it in a moment
    root.style.setProperty(k, frame.vars[k]);
  });

  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var many = function (n, f) { for (var i = 0, s = ''; i < n; i++) s += f(i); return s; };
  /** A grey bar: width, height, and any extra style. */
  var bar = function (w, h, more) { return '<i class="sk" style="width:' + w + ';height:' + (h || 12) + 'px;' + (more || '') + '"></i>'; };
  var W = ['62%', '44%', '71%', '53%', '38%', '66%'];
  var now = new Date(), wide = matchMedia('(min-width: 960px)').matches;
  var date = function (d, o) { return d.toLocaleDateString('en-US', o); };

  var hero = function (page, title, narrow, lines) {
    var was = (frame.hero || {})[page], tall = was && Math.abs(was[0] - innerWidth) < 40 ? +was[1] : 0;   // its height last time, at this width
    return '<div class="hero nophoto"' + (tall ? ' style="height:' + tall + 'px;min-height:0"' : '') + '><div class="hero-in' + (narrow ? ' narrow' : '') + '"><h1>' + esc(title) + '</h1>' + (lines || '') + '</div></div>';
  };
  var heading = function (t) { return '<div class="section"><div class="section-head"><h2>' + t + '</h2></div>'; };
  var chips = function (widths, style) { return '<div class="filters" style="' + (style || '') + '">' + widths.map(function (w) { return '<span class="chip">' + bar(w + 'px', 11) + '</span>'; }).join('') + '</div>'; };
  var task = function (i) {
    return '<div class="task"><span class="check"></span><span class="t-body">' + bar(W[i % 6], 14, 'margin:3px 0') + bar('28%', 11, 'margin:3px 0') + '</span>' + bar('34px', 24) + '</div>';
  };

  var pages = {
    today: function () {
      return hero('today', date(now, { weekday: 'long' }), true, '<div class="sub">' + date(now, { month: 'long', day: 'numeric' }) + '</div><p class="summary">' + bar('min(300px, 80%)', 15) + '</p><span class="updated">' + bar('110px', 11) + '</span>') +
        '<div class="page narrow">' + chips([17, 34, 50, 84, 52]) +
        '<div class="day today"><div class="day-head"><span class="dinfo"><span class="dline"><span class="d1">Today</span></span>' + bar('90px', 11, 'margin:3px 0') + '</span></div>' +
        '<div class="progress"></div><div class="day-body">' + many(6, task) + '</div></div></div>';
    },
    calendar: function () {
      var mon = new Date(now); mon.setDate(now.getDate() - (now.getDay() + 6) % 7);
      var n = wide ? 7 : 1;
      var grid = '<div class="cal' + (n === 1 ? ' one' : '') + '" style="--days:' + n + '"><div class="cal-dh" style="border-left:0"></div>' +
        many(n, function (i) { var d = new Date(mon); d.setDate(mon.getDate() + i); return '<div class="cal-dh' + (d.toDateString() === now.toDateString() ? ' today' : '') + '">' + date(d, { weekday: 'short' }) + '<b>' + d.getDate() + '</b></div>'; }) +
        '<div class="cal-ad-label">Due</div><div class="cal-allday">' + many(n, function () { return '<div>' + bar('100%', 20) + bar('100%', 20) + '</div>'; }) + '</div>' +
        '<div class="cal-scroll"><div class="cal-hours"></div>' + many(n, function (i) {
          return '<div class="cal-col" style="height:864px">' + bar('calc(100% - 6px)', [70, 48, 92, 60, 48, 76, 56][i], 'position:absolute;left:3px;top:' + [120, 336, 216, 480, 168, 384, 264][i] + 'px') + '</div>'; }) + '</div></div>';
      var tools = '<div class="tools">' + many(2, function () { return '<div class="tool">' + bar('22px', 22) + '<span style="flex:1">' + bar('70%', 13) + '</span></div>'; }) + '</div>';
      var nav = '<div class="cal-nav" style="min-height:40px;padding-left:46px">' + bar('150px', 20) + '</div>';
      return hero('calendar', 'Calendar', false, '<div class="sub">' + bar('120px', 14) + '</div>') + '<div class="page">' + nav +
        (wide ? '<div class="cal-layout">' + grid + '<div class="stack">' + tools + '</div></div>'
          : '<div class="daterow">' + many(7, function () { return '<span class="sk" style="height:84px"></span>'; }) + '</div><div class="dayhead"><h2>Today</h2>' + bar('110px', 12, 'margin:6px 0') + '</div><div style="margin-bottom:14px">' + tools + '</div>' + grid) + '</div>';
    },
    grades: function (id) {
      if (id) return '<div class="page"><div style="padding-top:18px">' + bar('90px', 14) + '</div><div class="class-hero"><div class="grow">' + bar('min(340px, 70%)', 38) + '</div></div>' +
        '<div class="card pad">' + bar('120px', 72) + bar('60%', 13, 'margin-top:16px') + bar('46%', 13, 'margin-top:10px') + '</div>' + heading(bar('150px', 20)) + many(4, task) + '</div></div>';
      return hero('grades', 'Grades', false, '<div class="sub">' + bar('130px', 14) + '</div>') + '<div class="page"><div class="class-list">' + many(frame.classes || 6, function (i) {
        return '<div class="class-row"><span class="cr-name">' + bar(W[i % 6], 15, 'margin:3px 0') + '</span><span class="letter">' + bar('40px', 40) + '</span><svg></svg>' +
          '<span class="cr-sub">' + bar('70px', 12, 'margin:5px 0') + '</span><span class="cr-note">' + bar('110px', 10, 'margin:4px 0') + '</span></div>'; }) + '</div></div>';
    },
    insights: function () {
      return hero('insights', 'Insights') + '<div class="page">' + heading('Grades over time') + chips([68, 62, 54, 70, 60, 58], 'margin-top:0;margin-bottom:12px') + '<div class="card">' + bar('100%', wide ? 420 : 380) + '</div></div>' +
        heading('What would help most') + '<div class="helps">' + many(4, function (i) { return '<div class="card help">' + bar('32px', 32, 'border-radius:50%') + '<span class="grow">' + bar(W[i], 13) + bar('80%', 11, 'margin-top:6px') + '</span></div>'; }) + '</div></div></div>';
    },
    dashboard: function () {
      var panel = function (n) { return '<div class="card widget">' + bar('110px', 18, 'margin-bottom:8px') + many(n, function (i) { return bar(W[i % 6], 14, 'margin:9px 0'); }) + '</div>'; };
      return hero('dashboard', 'Home', false, '<div class="sub">' + date(now, { weekday: 'long' }) + ', ' + date(now, { month: 'short', day: 'numeric' }) + '</div>') +
        '<div class="page"><div class="dash"><div class="dash-col">' + panel(7) + panel(4) + '</div><div class="dash-col">' + panel(3) + panel(6) + '</div></div></div>';
    },
    other: function (page, title) {
      return hero(page, title) + '<div class="page"><div class="card pad" style="margin-top:22px">' + many(5, function (i) { return bar(W[i], 14, 'margin:14px 0'); }) + '</div></div>';
    },
  };

  function draw() {
    if (!splash.isConnected || splash.dataset.leaving) return;
    var at = where(), p = at[0], tabs = frame.tabs;
    // A computer with Home turned on opens there first, once per visit (Shell in app.tsx).
    if (!p && tabs[0] && tabs[0][0] === '/dashboard') { try { if (!sessionStorage.getItem('inklein.dashOnce')) p = 'dashboard'; } catch (e) { /* fine */ } }
    var body = p === 'calendar' || p === 'insights' || p === 'dashboard' ? pages[p]() : p === 'grades' ? pages.grades(at[1])
      : p === 'settings' ? pages.other('settings', 'You') : p === 'admin' ? pages.other('admin', 'Admin') : pages.today();
    var on = '/' + (/^(calendar|grades|insights|dashboard|settings|admin)$/.test(p) ? p : '');
    var idx = tabs.findIndex(function (t) { return t[0] === on; });
    splash.innerHTML = '<div class="appbar"><span class="mark">' + WORDMARK + '</span><span class="where"></span>' +
      many(4, function () { return '<span class="iconbtn">' + bar('21px', 21, 'border-radius:50%') + '</span>'; }) + bar('34px', 34, 'border-radius:50%') + '</div>' +
      '<div class="skel-main" aria-hidden="true">' + body + '</div>' +
      // The tabs work already: tapping one shows that page's outline and opens it when it's ready.
      '<nav class="tabbar" aria-label="Sections"><div class="tabs-in" style="--i:' + Math.max(0, idx) + ';--n:' + tabs.length + '"><span class="tab-ind"' + (idx < 0 ? ' style="opacity:0"' : '') + '></span>' +
      tabs.map(function (t, i) { return '<a class="tab" href="#' + esc(t[0]) + '"' + (i === idx ? ' aria-current="page"' : '') + '><b>' + esc(t[1]) + '</b><small>' + bar('46px', 8) + '</small></a>'; }).join('') + '</div></nav>';
  }
  splash.classList.add('skel');
  root.classList.add('skel-on');
  draw();
  addEventListener('hashchange', draw);
})();
