// Run:  node tests/readiness.test.js
// "Ready for real people" checks: every screen on small phones up to desktop, light and dark,
// a brand-new empty account, tapping every safe button, broken text (NaN / undefined), and size budgets.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..', 'public');
const stub = fs.readFileSync(path.join(__dirname, 'supabase-stub.js'), 'utf8');
const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' -> ' + extra : '')); } };

const VIEWS = ['home', 'log', 'fitness', 'trends', 'insights', 'appointments', 'report', 'library'];
const PANES = ['hub', 'reminders', 'general', 'security', 'data', 'manage', 'help', 'info', 'medid', 'family', 'features'];
// words on buttons we never press in the fuzz pass (they end the session, delete, leave or open the outside world)
const SKIP = /delete|remove|erase|reset|sign out|log out|exit demo|migraine demo|close account|disconnect|revoke|withdraw|clear|print|download|save now|back up|export|share|copy|call|911|988|send|connect|upload|choose file|import|restore|install|feedback|take a photo|scan/i;

// visible broken text: NaN, undefined, [object Object], "null" as a word
const BROKEN = /\bNaN\b|\bundefined\b|\[object [A-Za-z]+\]|(^|\s)null(\s|$)|Infinity/;

(async () => {
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' }); fs.createReadStream(p).pipe(res);
  }).listen(0);
  const base = 'http://localhost:' + server.address().port;
  const browser = await chromium.launch();

  async function open(url, { width, height = 800, theme = 'light', fakeCfg = null } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
    const pg = await ctx.newPage(); const errs = [];
    pg.on('pageerror', e => errs.push(e.message));
    pg.on('dialog', d => d.dismiss().catch(() => {}));
    await pg.addInitScript(t => { try { localStorage.setItem('threadwell-theme', t); localStorage.setItem('mct-tour-done', '1'); } catch (e) {} }, theme);
    if (fakeCfg) { await pg.addInitScript(c => { window.__fake = c; }, fakeCfg); await pg.route('**/supabase-js*', r => r.fulfill({ body: fake, contentType: 'application/javascript' })); }
    else await pg.route('**/supabase-js*', r => r.fulfill({ body: stub, contentType: 'application/javascript' }));
    await pg.route(/open-meteo|pwnedpasswords|cdnjs/, r => r.fulfill({ status: 200, body: '' }));
    if (fakeCfg) await pg.route('**/supabase-js*', r => r.fulfill({ body: fake, contentType: 'application/javascript' })); else await pg.route('**/supabase-js*', r => r.fulfill({ body: stub, contentType: 'application/javascript' }));
    await pg.goto(base + url); await pg.waitForTimeout(1500);
    for (let i = 0; i < 3; i++) { const s = await pg.$('button:text-is("Skip"):visible'); if (s) { await s.click(); await pg.waitForTimeout(200); } }
    return { ctx, pg, errs };
  }
  // what sticks out past the right edge of the screen (ignores things inside sideways-scrolling strips)
  const overflow = pg => pg.evaluate(() => {
    const W = document.documentElement.clientWidth, bad = [];
    if (document.documentElement.scrollWidth > W + 1) bad.push('page scrolls sideways (' + document.documentElement.scrollWidth + ' > ' + W + ')');
    document.querySelectorAll('body *').forEach(el => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.position === 'fixed') return;
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { clipped = true; break; } p = p.parentElement; }
      if (!clipped && r.right > W + 1 && bad.length < 6) bad.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) + ' right=' + Math.round(r.right));
    });
    return bad;
  });
  const brokenText = pg => pg.evaluate(re => {
    const R = new RegExp(re), hits = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while ((n = walk.nextNode())) {
      const el = n.parentElement; if (!el || el.closest('script,style,[hidden],.hidden')) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      if (R.test(n.textContent)) hits.push(n.textContent.trim().slice(0, 80));
    }
    return hits.slice(0, 5);
  }, BROKEN.source);
  const tinyTargets = pg => pg.evaluate(() => {
    const out = [];
    document.querySelectorAll('button, a[href], [role="button"], input[type="checkbox"], input[type="radio"]').forEach(el => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.closest('[hidden],.hidden')) return;
      if (getComputedStyle(el).visibility === 'hidden') return;
      if (el.closest('p, li') && el.tagName === 'A') return; // links inside sentences are fine
      if (r.width < 24 || r.height < 24) {
        // WCAG 2.2 spacing exception: a small target is fine if a 24px circle on its centre touches no other target
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const crowded = [...document.querySelectorAll('button, a[href], [role="button"]')].some(o => { if (o === el) return false; const q = o.getBoundingClientRect(); if (!q.width) return false; const dx = Math.max(q.left - cx, 0, cx - q.right), dy = Math.max(q.top - cy, 0, cy - q.bottom); return Math.hypot(dx, dy) < 12; });
        if (!crowded) return;
        out.push((el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 30) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
    });
    return out;
  });

  // 1. Every screen, five screen sizes, light and dark
  console.log('Every screen at every size (demo data)');
  for (const width of [320, 375, 414, 768, 1366]) for (const theme of ['light', 'dark']) {
    const { ctx, pg, errs } = await open('/?demo=autoimmune', { width, theme });
    const probs = [], broken = [];
    for (const v of VIEWS) {
      await pg.evaluate(v => { switchView(v); window.scrollTo(0, 0); }, v); await pg.waitForTimeout(250);
      const o = await overflow(pg); if (o.length) probs.push(v + ': ' + o.join(', '));
      const b = await brokenText(pg); if (b.length) broken.push(v + ': ' + b.join(' | '));
    }
    await pg.evaluate(() => openSettings()); await pg.waitForTimeout(250);
    for (const p of PANES) {
      await pg.evaluate(p => showSetPane(p), p); await pg.waitForTimeout(150);
      const o = await overflow(pg); if (o.length) probs.push('settings/' + p + ': ' + o.join(', '));
      const b = await brokenText(pg); if (b.length) broken.push('settings/' + p + ': ' + b.join(' | '));
    }
    ok(`${width}px ${theme}: nothing sticks out sideways on ${VIEWS.length} screens and ${PANES.length} settings pages`, !probs.length, probs.slice(0, 4).join(' || '));
    ok(`${width}px ${theme}: no NaN / undefined / null text anywhere`, !broken.length, broken.slice(0, 4).join(' || '));
    ok(`${width}px ${theme}: no JavaScript errors`, !errs.length, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 2. Small tap targets on a phone
  console.log('Tap targets (390px)');
  {
    const { ctx, pg } = await open('/?demo=autoimmune', { width: 390 });
    const small = [];
    for (const v of VIEWS) { await pg.evaluate(v => switchView(v), v); await pg.waitForTimeout(200); (await tinyTargets(pg)).forEach(t => small.push(v + ': ' + t)); }
    ok('every button and link is at least 24x24 px (WCAG 2.2 target size)', !small.length, small.slice(0, 8).join(' || '));
    await ctx.close();
  }

  // 3. Tap every safe button on every screen
  console.log('Tapping every safe button');
  {
    const { ctx, pg, errs } = await open('/?demo=autoimmune', { width: 390 });
    let pressed = 0; const afterErr = [];
    for (const v of VIEWS) {
      await pg.evaluate(v => { switchView(v); window.scrollTo(0, 0); }, v); await pg.waitForTimeout(200);
      const n = await pg.evaluate(v => {
        const vis = el => { const r = el.getBoundingClientRect(); return r.width && r.height && !el.closest('[hidden],.hidden') && getComputedStyle(el).visibility !== 'hidden'; };
        const root = document.getElementById('view-' + v); if (!root) return 0;
        const list = [...root.querySelectorAll('button')].filter(vis);
        list.forEach((b, i) => b.setAttribute('data-fz', v + i));
        return list.length;
      }, v);
      for (let i = 0; i < n; i++) {
        const sel = `[data-fz="${v}${i}"]`;
        const label = await pg.evaluate(s => { const b = document.querySelector(s); return b ? (b.getAttribute('aria-label') || b.textContent || '').trim() : null; }, sel);
        if (label === null || SKIP.test(label)) continue;
        const before = errs.length;
        await pg.evaluate(s => { const b = document.querySelector(s); if (b) b.click(); }, sel).catch(() => {});
        await pg.waitForTimeout(120); pressed++;
        if (errs.length > before) afterErr.push(v + ' / "' + label.slice(0, 30) + '": ' + errs[errs.length - 1]);
        // close anything that opened and go back to the screen
        await pg.keyboard.press('Escape').catch(() => {});
        await pg.evaluate(v => { document.querySelectorAll('.overlay:not(.hidden), .sheet-bg.open').forEach(o => { const c = o.querySelector('[aria-label="Close"], .close, .x'); if (c) c.click(); }); try { closeMore(); } catch (e) {} if (typeof currentView !== 'undefined' && currentView !== v) switchView(v); }, v).catch(() => {});
      }
    }
    ok(`pressed ${pressed} buttons across ${VIEWS.length} screens with no JavaScript errors`, !afterErr.length, afterErr.slice(0, 5).join(' || '));
    await ctx.close();
  }

  // 4. A brand-new person with nothing logged yet
  console.log('Brand-new account (fake backend, no data)');
  {
    const { ctx, pg, errs } = await open('/', { width: 390, fakeCfg: { session: true, rows: { profiles: { username: 'newbie', full_name: 'New Person' } } } });
    await pg.waitForTimeout(1200);
    ok('new account reaches the app', await pg.evaluate(() => currentUserId === 'user-1'));
    try { await pg.evaluate(() => { try { closeOnboarding(); } catch (e) {} document.querySelectorAll('.overlay').forEach(o => o.classList.add('hidden')); }); } catch (e) {}
    const broken = [], probs = [];
    for (const v of VIEWS) {
      await pg.evaluate(v => { switchView(v); window.scrollTo(0, 0); }, v); await pg.waitForTimeout(250);
      const b = await brokenText(pg); if (b.length) broken.push(v + ': ' + b.join(' | '));
      const o = await overflow(pg); if (o.length) probs.push(v + ': ' + o.join(', '));
    }
    ok('empty screens show no NaN / undefined / null', !broken.length, broken.join(' || '));
    ok('empty screens fit the phone', !probs.length, probs.join(' || '));
    const ribbon = await pg.evaluate(() => { switchView('home'); return (document.getElementById('ribbonFoot') || {}).textContent || ''; });
    ok('Home explains the day colours before the first check-in', /Check in and each day fills in/.test(ribbon), ribbon);
    // first check-in from a clean slate
    await pg.evaluate(() => { switchView('log'); viewingDate = todayStr(); const l = ensureLog(todayStr()); l.pain = 2; l.energy = 7; l.mood = 8; l.touched = { pain: true, energy: true, mood: true }; persist(); render(); switchView('home'); });
    await pg.waitForTimeout(300);
    const after = await pg.evaluate(() => document.getElementById('ribbonFoot').textContent);
    ok('after the first check-in today shows as a good day', /1 good/.test(after), after);
    ok('no JavaScript errors for a new account', !errs.length, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // 5. Size budget: phones on slow data
  console.log('Size');
  const kb = f => Math.round(fs.statSync(path.join(root, f)).size / 1024);
  const total = ['index.html', 'app.js', 'style.css', 'fonts/bricolage.woff2', 'fonts/atkinson.woff2'].reduce((a, f) => a + kb(f), 0);
  ok(`first load is ${total} KB before compression (budget 1,200 KB)`, total < 1200);
  ok('fonts are self-hosted (no Google Fonts request)', !/fonts\.googleapis/.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8') + fs.readFileSync(path.join(root, 'style.css'), 'utf8')));

  // 6. Privacy: no ad trackers, legal text in sync, PDF reader loads under the page's security rules
  console.log('Privacy and trackers');
  const TRACKERS = /facebook\.net|connect\.facebook|fbevents|google-analytics|googletagmanager|\bgtag\(|doubleclick|hotjar|segment\.(io|com)|mixpanel|amplitude|clarity\.ms|tiktok\.com\/i18n\/pixel|analytics\.tiktok|snap\.licdn|static\.ads-twitter|sentry\.io|fullstory|heap(analytics)?\.|cloudflareinsights|posthog/;
  const served = ['index.html', 'app.js', 'sw.js', 'terms.html', 'docs.html', '_headers'].map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]);
  const hits = served.filter(([, t]) => TRACKERS.test(t)).map(([f, t]) => f + ': ' + t.match(TRACKERS)[0]);
  ok('no ad or analytics trackers anywhere in the app', !hits.length, hits.join(' | '));
  const csp = (fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  const hosts = (csp.match(/https:\/\/[^\s;]+/g) || []).filter(h => !/xebaboioiydakvjbqvhq\.supabase\.co|api\.pwnedpasswords\.com|api\.open-meteo\.com|cdn\.jsdelivr\.net/.test(h));
  ok('the page may only talk to the services the privacy policy lists', !hosts.length, hosts.join(' '));
  {
    const page = fs.readFileSync(path.join(root, 'terms.html'), 'utf8'), app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const date = (page.match(/Last updated: ([A-Z][a-z]+ \d+, \d{4})/) || [])[1];
    ok('in-app privacy policy and terms match terms.html (run tools/sync-legal.py)', !!date && app.includes('Last updated: ' + date) && app.includes('Patient-portal records') && app.includes('Health Breach Notification Rule'));
    const { ctx, pg, errs } = await open('/?demo=1', { width: 390 });
    await pg.waitForTimeout(800);
    const pdf = await pg.evaluate(async () => { try { const l = await pdfLib(); return typeof l.getDocument; } catch (e) { return 'failed: ' + (e && (e.message || e.type) || e); } });
    ok('the PDF reader for medical documents loads', pdf === 'function', pdf);
    ok('no JavaScript errors loading the PDF reader', !errs.length, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  await browser.close(); server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
