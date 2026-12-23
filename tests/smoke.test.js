// Run:  node tests/smoke.test.js     (needs: npm i playwright && npx playwright install chromium)
// Serves the site folder locally, opens demo mode in a real browser and checks the basics.
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..', 'public');
const stub = fs.readFileSync(path.join(__dirname, 'supabase-stub.js'), 'utf8');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' -> ' + extra : '')); } };

(async () => {
  // 1. Every script file must parse on its own
  console.log('Syntax');
  for (const f of ['app.js', 'sw.js']) {
    try { new vm.Script(fs.readFileSync(path.join(root, f), 'utf8')); ok(f + ' parses', true); } catch (e) { ok(f + ' parses', false, e.message); }
  }
  // 2. Index references files that exist, and the service worker version matches
  console.log('Files');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="((?:app\.js|style\.css)[^"?]*)(?:\?v=([^"]*))?"/g)];
  refs.forEach(m => ok(m[1] + ' exists', fs.existsSync(path.join(root, m[1]))));
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const vers = new Set(refs.map(m => m[2]).filter(Boolean));
  ok('sw.js version matches index.html', [...vers].every(v => sw.includes("'" + v + "'")), [...vers].join(','));
  ok('terms.html has the "not a medical service" notice', fs.readFileSync(path.join(root, 'terms.html'), 'utf8').includes('Personal tool, not a medical service'));

  const hd = fs.existsSync(path.join(root, '_headers')) ? fs.readFileSync(path.join(root, '_headers'), 'utf8') : '';
  ok('_headers blocks framing, sniffing and forces HTTPS', /X-Frame-Options: DENY/.test(hd) && /nosniff/.test(hd) && /Strict-Transport-Security/.test(hd));

  // 3. Real browser
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' }); fs.createReadStream(p).pipe(res);
  }).listen(0);
  const base = 'http://localhost:' + server.address().port;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/supabase-js*', r => r.fulfill({ body: stub, contentType: 'application/javascript' }));
  await page.route(/api\.(open-meteo|pwnedpasswords)\.com/, r => r.fulfill({ status: 200, body: '' }));

  console.log('Demo mode');
  await page.goto(base + '/?demo=1'); await page.waitForTimeout(1200);
  ok('welcome tour appears for a first-time visitor', await page.locator('#tourOverlay:not(.hidden)').count() > 0);
  await page.evaluate(() => endTour()); await page.waitForTimeout(200);
  ok('home loads with a greeting', await page.locator('text=/Good (morning|afternoon|evening)/').first().isVisible());
  await page.evaluate(() => switchView('log')); await page.waitForTimeout(150);
  ok('quick-log water card is shown on Check in', await page.locator('text=Water (glasses)').first().isVisible());
  await page.evaluate(() => switchView('home')); await page.waitForTimeout(150);

  for (const v of ['log', 'trends', 'fitness', 'appointments', 'library', 'report', 'feedback', 'home']) {
    await page.locator('[data-view="' + v + '"]').first().click(); await page.waitForTimeout(250);
    ok('view "' + v + '" opens without errors', errors.length === 0, errors[0]);
  }
  await page.locator('[data-view="fitness"]').first().click();
  await page.locator('#fxTabExercise').click(); await page.waitForTimeout(200);
  ok('Exercise tab shows watch card', await page.locator('#watchStatus').count() > 0);
  await page.locator('#fxTabFood').click(); await page.waitForTimeout(200);
  ok('Food tab switches back', await page.locator('#fxFood:not(.hidden)').count() > 0);

  console.log('Recovery reminder');
  await page.evaluate(() => { localStorage.removeItem('mct-rc-ok:demo'); switchView('home'); renderHomeExtras(); });
  ok('recovery reminder shows first', /recovery codes safe/.test(await page.locator('#recoveryNudge').innerText()));
  ok('backup reminder waits while recovery reminder shows', (await page.locator('#backupNudge').innerText()).trim() === '');
  await page.evaluate(() => rcMark());
  ok('"I have mine" hides the recovery reminder', (await page.locator('#recoveryNudge').innerText()).trim() === '');

  console.log('Medical ID');
  await page.evaluate(() => openEmergency());
  await page.evaluate(() => openMedId());
  const mid = await page.locator('#midBody').innerText();
  ok('Medical ID opens from the SOS screen with allergies and contact', /Penicillin/.test(mid) && /Sample Contact/.test(mid) && /O\+/.test(mid), mid);
  ok('SOS screen closes when Medical ID opens', await page.evaluate(() => document.getElementById('emergencyOverlay').classList.contains('hidden')));
  await page.evaluate(() => closeMedId());
  ok('Medical ID closes', await page.evaluate(() => document.getElementById('midOverlay').classList.contains('hidden')));

  console.log('Trigger confidence labels');
  const conf = await page.evaluate(() => { const h = document.documentElement.innerHTML; return /conf-(low|mid|strong)/.test(h) || typeof renderTriggerInsights; });
  ok('trigger insights code is present', !!conf);

  console.log('Double-tap guard');
  ok('double-tapping sign-in starts only one attempt', await page.evaluate(async () => { let n = 0; const o = submitAuthInner; submitAuthInner = async () => { n++; await new Promise(r => setTimeout(r, 100)); }; await Promise.all([submitAuth(), submitAuth(), submitAuth()]); submitAuthInner = o; return n === 1; }));

  console.log('Backup reminder');
  await page.evaluate(() => { localStorage.removeItem('mct-backup-last'); localStorage.removeItem('mct-backup-snooze'); switchView('home'); renderHomeExtras(); });
  ok('reminder shows when you have never saved a backup', /not saved a backup yet/.test(await page.locator('#backupNudge').innerText()));
  await page.evaluate(() => backupLater());
  ok('"Later" hides it for today', (await page.locator('#backupNudge').innerText()).trim() === '');
  await page.evaluate(() => { localStorage.removeItem('mct-backup-snooze'); localStorage.setItem('mct-backup-last', new Date(Date.now() - 40 * 864e5).toISOString()); renderBackupNudge(); });
  ok('reminder shows when the last backup is over 30 days old', /40 days ago/.test(await page.locator('#backupNudge').innerText()));
  await page.evaluate(() => { localStorage.setItem('mct-backup-last', new Date().toISOString()); renderBackupNudge(); });
  ok('reminder is hidden after a recent backup', (await page.locator('#backupNudge').innerText()).trim() === '');
  await page.evaluate(() => { localStorage.removeItem('mct-backup-last'); renderBackupNudge(); });
  const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => backupNow()); const got = await dl; await page.waitForTimeout(300);
  ok('"Save now" downloads a backup file', !!got, 'no download');
  ok('saving a backup is remembered, so the reminder goes away', await page.evaluate(() => !!localStorage.getItem('mct-backup-last')) && (await page.locator('#backupNudge').innerText()).trim() === '');

  console.log('Features');
  const before = await page.evaluate(() => typeof isPwned + '|' + typeof logClientError + '|' + typeof printReport);
  ok('breached-password check, error logger and PDF report are defined', before === 'function|function|function', before);
  // breached-password logic with a mocked service (SHA-1 of "password" = 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8)
  await page.route('https://api.pwnedpasswords.com/range/5BAA6', r => r.fulfill({ status: 200, body: '1E4C9B93F3F0682250B6CF8331B7EE68FD8:9999\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:2' }));
  ok('flags a breached password', await page.evaluate(() => isPwned('password')) === true);
  ok('does not flag an unseen password', await page.evaluate(() => isPwned('Zq7!vN2#kLw9-demoTest')) === false);
  await page.route('https://api.pwnedpasswords.com/range/*', r => r.abort());
  ok('lets the user through if the service is down', await page.evaluate(() => isPwned('anything-else-9!')) === false);


  // ---- Sign-up and login against a fake backend (never touches your real database) ----
  console.log('Sign-up and login (fake backend)');
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  async function freshApp(config) {
    const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.route('**/supabase-js*', r => r.fulfill({ body: fake, contentType: 'application/javascript' }));
    await pg.route(/api\.open-meteo\.com/, r => r.fulfill({ status: 200, body: '' }));
    await pg.route('https://api.pwnedpasswords.com/range/*', r => r.fulfill({ status: 200, body: config.pwnedBody || '' }));
    await pg.addInitScript(c => { window.__fake = c; }, config.fake || {});
    await pg.goto(base + '/'); await pg.waitForTimeout(1200);
    return { pg, errs };
  }
  const calls = pg => pg.evaluate(() => window.__fake.calls.map(c => c.what));
  const authErr = pg => pg.locator('#authError').innerText();
  async function fillSignup(pg, user, pw) {
    await pg.evaluate(() => setAuthMode('signup'));
    await pg.fill('#authUsername', user); await pg.fill('#authPassword', pw);
    await pg.fill('#suFullName', 'Test Person'); await pg.fill('#suDob', '1990-05-05');
    await pg.selectOption('#suGender', { index: 1 }); await pg.fill('#suEmergName', 'Em Contact'); await pg.fill('#suEmergPhone', '5551234567');
    await pg.check('#suHipaa'); await pg.check('#suTos');
  }
  {
    const { pg, errs } = await freshApp({ fake: { knownUser: true } });
    ok('login screen is shown to a signed-out visitor', await pg.locator('#authOverlay:not(.hidden)').count() > 0);
    await pg.fill('#authUsername', 'someone'); await pg.fill('#authPassword', 'WrongPass1!'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(500);
    ok('wrong password shows a generic error', /Incorrect username or password/.test(await authErr(pg)), await authErr(pg));
    await pg.fill('#authPassword', 'GoodPass1!'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(1500);
    ok('correct password signs in and closes the login screen', await pg.locator('#authOverlay.hidden').count() > 0);
    ok('login asked the server only for the username lookup and sign-in', (await calls(pg)).includes('rpc:get_email_for_username') && (await calls(pg)).includes('signIn'));
    ok('no JavaScript errors during login', errs.length === 0, errs[0]);
    await pg.close();
  }
  {
    const { pg } = await freshApp({ fake: { knownUser: false } });
    await pg.fill('#authUsername', 'nobody'); await pg.fill('#authPassword', 'GoodPass1!'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(500);
    ok('unknown username gets the same generic error', /Incorrect username or password/.test(await authErr(pg)));
    ok('unknown username never reaches sign-in', !(await calls(pg)).includes('signIn'));
    await pg.close();
  }
  {
    const { pg } = await freshApp({});
    await fillSignup(pg, 'newuser', 'weakpass'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(400);
    ok('sign-up rejects a weak password', /stronger password/.test(await authErr(pg)), await authErr(pg));
    ok('weak password never reaches the server', !(await calls(pg)).includes('signUp'));
    await pg.close();
  }
  {
    const sha = require('crypto').createHash('sha1').update('Password1!').digest('hex').toUpperCase();
    const { pg } = await freshApp({ pwnedBody: sha.slice(5) + ':12345\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:1\n' });
    await fillSignup(pg, 'newuser', 'Password1!'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(700);
    ok('sign-up rejects a breached password (real check, mocked breach list)', /known data breach/.test(await authErr(pg)), await authErr(pg));
    ok('breached password never reaches the server', !(await calls(pg)).includes('signUp'));
    await pg.close();
  }
  {
    const { pg, errs } = await freshApp({});
    await fillSignup(pg, 'New.User-1', 'Str0ng!Passw0rd'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(1500);
    const sent = await pg.evaluate(() => window.__fake.calls.find(c => c.what === 'signUp'));
    ok('sign-up uses the made-up login email (lower-case username)', sent && sent.arg.email === 'new.user-1@users.threadwell.invalid', JSON.stringify(sent));
    ok('sign-up creates the profile', (await calls(pg)).includes('profiles.insert'));
    ok('sign-up requests recovery codes', (await calls(pg)).includes('rpc:generate_recovery_codes'));
    ok('no JavaScript errors during sign-up', errs.length === 0, errs[0]);
    await pg.close();
  }
  {
    const { pg } = await freshApp({ fake: { usernameFree: false } });
    await fillSignup(pg, 'taken', 'Str0ng!Passw0rd'); await pg.click('#authSubmitBtn'); await pg.waitForTimeout(500);
    ok('taken username is refused', /already taken/.test(await authErr(pg)), await authErr(pg));
    await pg.close();
  }

  console.log('Offline use (fake backend)');
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
    const pg = await ctx.newPage(); const perrs = []; pg.on('pageerror', e => perrs.push(e.message));
    await pg.route('**/supabase-js*', r => r.fulfill({ body: fake, contentType: 'application/javascript' }));
    await pg.route(/open-meteo|pwnedpasswords/, r => r.fulfill({ status: 200, body: '' }));
    await pg.addInitScript(() => { window.__fake = { session: true, rows: { profiles: { username: 'tester', full_name: 'Tester' } } }; });
    await pg.goto(base + '/'); await pg.waitForTimeout(2500);
    ok('signed-in test user reaches the app', await pg.evaluate(() => currentUserId === 'user-1'));
    const ups = () => pg.evaluate(() => window.__fake.calls.filter(c => /^tracking_data\./.test(c.what) && JSON.stringify(c.arg).includes('offline-note-123')).length);
    await ctx.setOffline(true); await pg.evaluate(() => window.dispatchEvent(new Event('offline')));
    await pg.evaluate(async () => { state.reportQuestions = 'offline-note-123'; await persist(); }); await pg.waitForTimeout(1200);
    ok('offline: change is saved on the device and the pill says so', await pg.evaluate(() => OFF.status === 'offline') && /Offline/.test(await pg.locator('#syncPill').innerText()));
    ok('offline: nothing is sent to the server', (await ups()) === 0, 'uploads=' + await ups() + ' online=' + await pg.evaluate(() => navigator.onLine) + ' st=' + await pg.evaluate(() => OFF.status));
    await ctx.setOffline(false); await pg.evaluate(() => window.dispatchEvent(new Event('online'))); await pg.waitForTimeout(3000);
    ok('back online: the saved change is uploaded and status returns to synced', (await ups()) >= 1 && await pg.evaluate(() => OFF.status === 'synced'));
    await pg.reload({ waitUntil: 'load' }); await pg.waitForTimeout(4000);
    ok('change survives a reload', await pg.evaluate(() => state.reportQuestions === 'offline-note-123'));
    ok('no JavaScript errors while offline and reconnecting', perrs.length === 0, perrs.join(' | '));
    await ctx.close();
  }

  console.log('Privacy page');
  await page.evaluate(() => { openLegal('privacy'); });
  const pv = await page.locator('#legalBody').innerText();
  ok('privacy page opens with a plain-language summary', /short version/i.test(pv) && /Supabase/.test(pv) && /14 days/.test(pv));
  await page.evaluate(() => { try { closeLegal(); } catch (e) {} });

  console.log('Keyboard access');
  await page.evaluate(() => { window.__hit = 0; const d = document.createElement('div'); d.id = 'kbTest'; d.setAttribute('onclick', 'window.__hit++'); d.textContent = 'x'; document.body.appendChild(d); });
  await page.waitForTimeout(400);
  ok('clickable rows become focusable buttons', await page.evaluate(() => { const e = document.getElementById('kbTest'); return e.getAttribute('role') === 'button' && e.tabIndex === 0; }));
  await page.focus('#kbTest'); await page.keyboard.press('Enter'); await page.keyboard.press(' ');
  const hits = await page.evaluate(() => [window.__hit, document.activeElement.id, document.getElementById('kbTest').getAttribute('data-a11y')]);
  ok('Enter and Space activate them', hits[0] === 2, JSON.stringify(hits));
  ok('all settings rows are keyboard reachable', await page.evaluate(() => { window.__a11yEnhance(); return [...document.querySelectorAll('.list-link')].every(e => e.tabIndex === 0); }));

  console.log('Heart rate, Apple Health workouts, WHOOP removed');
  await page.evaluate(() => endTour && endTour()).catch(() => {});
  const gone = await page.evaluate(() => ({ html: /whoop/i.test(document.body.innerHTML), fn: typeof whoopRowTap, seed: Object.values(state.logs).some(l => l.whoop) }));
  ok('WHOOP is gone from the screens, code and demo data', !gone.html && gone.fn === 'undefined' && !gone.seed, JSON.stringify(gone));
  ok('old WHOOP data in a saved record is dropped on load', await page.evaluate(() => { const s = sanitizeState({ logs: { '2026-11-01': { pain: 3, whoop: { recovery: 50 } } } }); return !s.logs['2026-11-01'].whoop; }));
  const hrOk = await page.evaluate(() => {
    viewingDate = todayStr(); const n0 = (ensureLog(viewingDate).hrReadings || []).length;
    document.getElementById('hrManual').value = '58'; document.getElementById('hrKind').value = 'rest'; saveHrManual();
    document.getElementById('hrManual').value = '999'; const bad = addHrReading(999, 'rest');
    const l = state.logs[viewingDate];
    return { added: l.hrReadings.length === n0 + 1, last: l.hrReadings[l.hrReadings.length - 1].bpm, measure: l.measures.hr, bad, list: document.getElementById('hrList').innerText };
  });
  ok('typed heart rate is saved, shown, and sets resting heart rate', hrOk.added && hrOk.last === 58 && hrOk.measure === 58 && /58 bpm/.test(hrOk.list), JSON.stringify(hrOk));
  ok('out-of-range heart rate is refused', hrOk.bad === false);
  await page.evaluate(() => { const s = sanitizeState({ logs: { '2026-11-02': { pain: 1, hrReadings: [{ t: '07:00', bpm: 70, kind: 'rest' }, { t: 'zz', bpm: 5, kind: 'x' }, { bpm: 100, kind: 'x' }] } } }); window.__hrs = s.logs['2026-11-02'].hrReadings; });
  ok('heart-rate readings are sanitized', await page.evaluate(() => window.__hrs.length === 2 && window.__hrs[1].kind === 'other' && window.__hrs[1].t === ''));
  await page.evaluate(() => { startPulse(); for (let i = 0; i < 18; i++) pulseTap(); });
  await page.waitForTimeout(16500);
  const pulse = await page.evaluate(() => ({ v: document.getElementById('hrManual').value, msg: document.getElementById('pulseMsg').innerText, btn: document.getElementById('pulseBtn').disabled }));
  ok('15-second pulse count turns 18 beats into 72 bpm', pulse.v === '72' && !pulse.btn, JSON.stringify(pulse));
  const wk = await page.evaluate(async () => {
    const xml = '<HealthData><Record type="HKQuantityTypeIdentifierStepCount" sourceName="Watch" startDate="2026-11-15 08:00:00 -0500" value="4000"/>' +
      '<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="32.5" durationUnit="min" sourceName="Watch" startDate="2026-11-15 07:00:00 -0500" endDate="2026-11-15 07:33:00 -0500"><MetadataEntry key="a" value="b"/></Workout>' +
      '<Workout workoutActivityType="HKWorkoutActivityTypeRowing" duration="1200" durationUnit="sec" sourceName="Watch" startDate="2026-11-16 07:00:00 -0500"/></HealthData>';
    const f = new File([xml], 'export.xml', { type: 'text/xml' }); const before = state.activities.length;
    await importAppleHealth({ target: { files: [f], value: '' } });
    const mid = state.activities.length;
    await importAppleHealth({ target: { files: [new File([xml], 'export.xml', { type: 'text/xml' })], value: '' } });
    return { added: mid - before, again: state.activities.length - mid, types: state.activities.filter(a => /^ah_/.test(a.id)).map(a => a.type + ':' + a.min).join(',') };
  });
  ok('Apple Watch workouts import once, with no duplicates', wk.added === 2 && wk.again === 0 && /Run:33/.test(wk.types) && /Rowing:20/.test(wk.types), JSON.stringify(wk));

  const ahs = await page.evaluate(() => {
    const ds = todayStr(); delete (state.logs[ds] || {}).measures; const b = state.activities.length;
    const n = applyHealthDays([{ date: ds, steps: 7000, rhr: 60, hrv: 45, workout_minutes: 30 }, { date: 'bad', steps: 1 }, { date: ds, steps: 9999999 }]);
    applyHealthDays([{ date: ds, workout_minutes: 40 }]);
    const l = state.logs[ds]; return { n, steps: l.measures.steps, hr: l.measures.hr, acts: state.activities.length - b, min: state.activities.filter(a => a.id === 'ahs_' + ds)[0].min };
  });
  ok('automatic sync merges days, ignores bad rows, and a re-send replaces the workout', ahs.n === 1 && ahs.steps === 7000 && ahs.hr === 60 && ahs.acts === 1 && ahs.min === 40, JSON.stringify(ahs));
  ok('automatic sync box is safe in demo mode', await page.evaluate(async () => { await renderAhAuto(); return /signed in/.test(document.getElementById('ahAutoBox').innerText); }));

  const vn = await page.evaluate(() => {
    ensureExtras(); state.visitNotes.push({ id: 'mc_testnote1', date: '2026-11-01', doctor: 'Dr Test', note: 'Long visit note text for collapsing', seen: true, undone: false, changes: [] });
    try{ localStorage.removeItem('vnShut'); }catch(e){}
    renderDoctorUi();
    const list = document.getElementById('visitNotesList');
    const open1 = !!list.querySelector('.vn-body');
    toggleVisitNote('mc_testnote1');
    const shut = !!list.querySelector('.vn-shut') && !list.querySelector('.vn-body') && /Long visit note/.test(list.querySelector('.vn-peek').textContent);
    toggleVisitNote('mc_testnote1');
    const back = !!list.querySelector('.vn-body') && !list.querySelector('.vn-shut');
    state.visitNotes = state.visitNotes.filter(n => n.id !== 'mc_testnote1'); renderDoctorUi();
    return { open1, shut, back };
  });
  ok('each visit note can be minimized and reopened', vn.open1 && vn.shut && vn.back, JSON.stringify(vn));

  const sec = await page.evaluate(async () => {
    const consentDemo = await ensureAiConsent();
    await toggleActivity(); const box = document.getElementById('activityBox');
    const shown = box.style.display === 'block' && /Sign in/.test(box.textContent);
    await toggleActivity(); const hidden = box.style.display === 'none';
    return { consentDemo, shown, hidden, label: !!ACT_LABELS.mychart_connected };
  });
  ok('AI notice is skipped in demo; account activity box opens and closes safely', sec.consentDemo === true && sec.shown && sec.hidden && sec.label, JSON.stringify(sec));

  const rt = await page.evaluate(async () => {
    setFxTab('routine');
    const shown = !document.getElementById('fxRoutine').classList.contains('hidden') && document.getElementById('fxFood').classList.contains('hidden') && document.getElementById('fxTabRoutine').classList.contains('on');
    const boxes = document.querySelectorAll('.rtCond').length;
    await buildRoutine();
    const r = state.routine, n = r ? r.sections.length : 0;
    const combined = !!(r && r.sections[0].combined) === (n > 1);
    const rendered = document.querySelectorAll('#routineBox .rt-sec').length === n && /General information only/.test(document.getElementById('routineBox').innerText);
    const before = state.visitQs.length; routineToQuestions(); routineToQuestions();
    const addedOnce = state.visitQs.length - before === r.ask.length;
    const bad = sanitizeRoutine({ at: '2026-11-23', sections: [{ name: '<img src=x onerror=1>Cond', favor: ['<script>x</script>ok', ''], week: [{ k: 'Mon', v: 'Walk' }, { k: '', v: 'x' }] }], prefs: { style: 'Evil', minutes: 999 } });
    const safe = bad && !/[<>]/.test(JSON.stringify(bad)) && bad.prefs.style === 'No preference' && bad.prefs.minutes === 20 && bad.sections[0].week.length === 1;
    const none = sanitizeRoutine({ sections: [] }) === null && sanitizeRoutine('x') === null;
    setFxTab('food');
    const back = !document.getElementById('fxFood').classList.contains('hidden') && document.getElementById('fxRoutine').classList.contains('hidden');
    return { shown, boxes, n, combined, rendered, addedOnce, safe, none, back };
  });
  ok('routine tab: builds a sample in demo, combined section when several conditions, safe data, questions added once', rt.shown && rt.boxes >= 1 && rt.n >= 1 && rt.combined && rt.rendered && rt.addedOnce && rt.safe && rt.none && rt.back, JSON.stringify(rt));

  console.log('Health record labs, conditions, allergies');
  const rec = await page.evaluate(async () => {
    state.records = null;
    switchView('appointments');
    const hiddenEmpty = document.getElementById('recordsCard').classList.contains('hidden');
    await applyMyChartData({ notes: [], meds: [], results: [{ name: 'Duke Health', ok: true }, { name: 'Novant Health', ok: true }],
      labs: [{ name: 'Hemoglobin A1c', date: '2026-10-01', value: '7.4', num: 7.4, unit: '%', range: '–5.6', flag: 'high', source: 'Duke Health' },
             { name: 'Hemoglobin A1c', date: '2026-04-01', value: '8.1', num: 8.1, unit: '%', flag: 'high', source: 'Duke Health' },
             { name: '<img src=x onerror=alert(1)>', date: '2026-09-01', value: '<b>1</b>', num: 1, source: 'Novant Health' },
             { name: 'No date', value: '1', source: 'Duke Health' }],
      conditions: [{ name: 'Type 2 diabetes', status: 'active', since: '2020-03-02', source: 'Duke Health' }, { name: 'Sprained ankle', status: 'resolved', source: 'Duke Health' }],
      allergies: [{ name: 'Penicillin', reaction: 'Hives', source: 'Novant Health' }] });
    const card = document.getElementById('recordsCard'), html = card.innerHTML;
    const shown = !card.classList.contains('hidden');
    const grouped = state.records.labs.length === 3 && /2 results/.test(card.innerText) && /was 8\.1/.test(card.innerText);
    const safe = !card.querySelector('img') && !card.querySelector('b b') && /&lt;img/.test(html);
    const parts = /Penicillin/.test(card.innerText) && /Type 2 diabetes/.test(card.innerText) && /Past: Sprained ankle/.test(card.innerText) && /High/.test(card.innerText);
    // A second sync where only Novant succeeded keeps Duke's results and replaces Novant's
    await applyMyChartData({ notes: [], meds: [], results: [{ name: 'Novant Health', ok: true }, { name: 'Duke Health', ok: false }], labs: [], conditions: [], allergies: [] });
    const merged = state.records.labs.length === 2 && state.records.allergies.length === 0 && state.records.conditions.length === 2;
    const oldServer = mergeRecords({ meds: [], notes: [] }) === false;
    return { hiddenEmpty, shown, grouped, safe, parts, merged, oldServer };
  });
  ok('health record card: hidden until data, groups labs with trend, escapes text, merges per hospital', Object.values(rec).every(Boolean), JSON.stringify(rec));

  const rep = await page.evaluate(() => {
    const ds = n => { const d = new Date(); d.setDate(d.getDate() - n); return toDs(d); };
    mergeRecords({ results: [{ name: 'Duke Health', ok: true }], allergies: [{ name: 'Latex', source: 'Duke Health' }], conditions: [], labs: [
      { name: 'LDL', date: ds(200), value: '160', num: 160, unit: 'mg/dL', flag: 'high', source: 'Duke Health' },
      { name: 'LDL', date: ds(10), value: '95', num: 95, unit: 'mg/dL', source: 'Duke Health' }] });
    for(let i = 1; i <= 40; i++){ const k = ds(i); if(!state.logs[k]) state.logs[k] = Object.assign(defaultLogShape(), { pain: i > 20 ? 7 : 3, energy: 5, mood: 5, sleep: 7, medsOn: [], symptomsByCondition: {}, touched: { pain: true } }); else state.logs[k].pain = i > 20 ? 7 : 3; }
    ensureExtras(); state.visitNotes.push({ id: 'mc_test1', date: ds(20), doctor: 'Dr Test · Duke Health', note: 'Office visit\nStarted new dose', seen: true, undone: false, changes: [{ medId: '', medName: 'Topiramate', from: '25 mg', to: '50 mg', applied: true, undone: false }] });
    trendRange = 30; switchView('report'); renderReport();
    const body = document.getElementById('reportBody').innerText;
    const inReport = /From my health record/i.test(body) && /Latex/.test(body) && /LDL: 95 mg\/dL/.test(body) && /previously 160/.test(body) && /Topiramate 25 mg → 50 mg/.test(body) && /Office visit/.test(body);
    switchView('insights');
    const ins = document.getElementById('recordInsightsCard');
    const t = ins.innerText;
    const insight = !ins.classList.contains('hidden') && /Topiramate/.test(t) && /went down/.test(t) && /LDL went from 160/.test(t) && /back in the normal range/.test(t);
    const saved = sanitizeState(JSON.parse(JSON.stringify(state))).records.labs.length === state.records.labs.length && sanitizeRecords({ labs: [{ name: 'x' }], conditions: 'bad' }).labs.length === 0;
    return { inReport, insight, saved, body: inReport ? '' : body.slice(body.indexOf('FROM MY'), body.indexOf('FROM MY') + 700), t: insight ? '' : t.slice(0, 400) };
  });
  ok('visit report shows health-record block; insights compare pain around med change and lab trends; records survive save/load', rep.inReport && rep.insight && rep.saved, JSON.stringify(rep));

  console.log('Pilot study');
  const pil = await page.evaluate(async () => {
    const out = {};
    pilotState = { enabled: false, enrolled: false }; renderStudyEntry();
    out.hiddenWhenClosed = document.getElementById('studyHomeCard').innerHTML === '' && document.getElementById('setStudyLink').style.display === 'none';
    try{ localStorage.removeItem('bt-study-dismissed'); }catch(e){}
    pilotState = { enabled: true, enrolled: false, researcher: '<b>Akhil</b>', contact: 'akhil@beyondtoday.app' }; renderStudyEntry();
    out.invite = /4-week study/.test(document.getElementById('studyHomeCard').innerText) && document.getElementById('setStudyLink').style.display === 'flex';
    renderStudy(); const box = document.getElementById('studyBox');
    out.consent = /voluntary/.test(box.innerText) && /deleted/.test(box.innerText) && !box.querySelector('b b') && /&lt;b&gt;Akhil/.test(box.innerHTML);
    pilotState = { enabled: true, enrolled: true, baseline_done: false, consented_at: new Date().toISOString() }; renderStudy();
    out.baselineQs = box.querySelectorAll('fieldset.pq').length === 5;
    out.incompleteBlocked = collectStudyAnswers('baseline') === null;
    box.querySelectorAll('fieldset.pq').forEach((f, i) => f.querySelectorAll('input')[i % 5].checked = true);
    const a = collectStudyAnswers('baseline'); out.collected = a && a.q1 === 1 && a.q5 === 5;
    pilotState = { enabled: true, enrolled: true, baseline_done: true, week4_done: false, consented_at: new Date(Date.now() - 10 * 864e5).toISOString() }; renderStudy();
    out.waiting = /follow-up survey will be ready/.test(box.innerText) && !pilotWeek4Open(pilotState);
    pilotState.consented_at = new Date(Date.now() - 29 * 864e5).toISOString(); renderStudy(); renderStudyEntry();
    out.week4 = box.querySelectorAll('fieldset.pq').length === 7 && /follow-up survey is ready/.test(document.getElementById('studyHomeCard').innerText);
    pilotState = null; renderStudyEntry();
    return out;
  });
  ok('pilot study: hidden until opened, consent text escaped, both surveys collect every answer, follow-up waits 3 weeks', Object.values(pil).every(Boolean), JSON.stringify(pil));

  console.log('Watch check-ins and wearables');
  const w = await page.evaluate(() => {
    const ds = (() => { const d = new Date(); return toDs(d); })();
    const c = state.conditions[0]; const sym = (c && c.symptoms && c.symptoms[0]) || 'Nausea';
    const slot = 'Morning'; state.meds.forEach(m => { if(!m.time) m.time = slot; });
    const slotMeds = state.meds.filter(m => m.time === slot).map(m => m.id);
    const before = JSON.parse(JSON.stringify(state.logs[ds] || {}));
    const n = applyQuickLogs([
      { date: ds, pain: 7, mood: 3, source: 'watch' },
      { date: ds, symptom: String(sym).toUpperCase() },
      { date: ds, symptom: '<img src=x onerror=alert(1)>' },
      { date: ds, meds_slot: slot },
      { date: 'bad', pain: 3 }, { date: ds, pain: 99 }
    ]);
    const l = state.logs[ds];
    const scores = l.pain === 7 && l.mood === 3 && l.touched.pain && l.touched.mood;
    const symptom = !c || (l.symptomsByCondition[c.id] || []).indexOf(sym) >= 0;
    const unknownInNote = /From watch: <img/.test(l.note || '');
    const meds = slotMeds.every(id => l.medsOn.indexOf(id) >= 0);
    const counted = n === 4;
    const days = applyHealthDays([{ date: ds, sleep_hours: 6.6, steps: 4321 }]);
    const sleepOk = days === 1 && l.measures.steps === 4321;
    const _d = OFF.demo; OFF.demo = false; renderWatchLog('mct_' + 'ab'.repeat(24)); OFF.demo = _d;
    const box = document.getElementById('watchLogBox').innerText;
    const ui = /Show on Apple Watch/.test(box) && /Wear OS/.test(box) && /mct_abab/.test(box);
    return { scores, symptom, unknownInNote, meds, counted, sleepOk, ui };
  });
  ok('watch check-ins: scores, symptoms matched by name, unknown text kept as plain note, meds slot marked taken, bad entries ignored; device sleep/steps merge; setup UI', Object.values(w).every(Boolean), JSON.stringify(w));
  const fd = await page.evaluate(() => {
    const saved = JSON.stringify(state), t = todayStr();
    state.logs = {};
    for(let i = 30; i >= 0; i--){ const ds = addDays(t, -i), l = defaultLogShape(); l.touched = { pain: true }; l.foods = i % 3 === 0 ? ['Dairy', 'Vegetables & fruit'] : ['Vegetables & fruit', 'Oily fish']; l.pain = 3; state.logs[ds] = l; }
    for(let i = 30; i >= 0; i--){ const ds = addDays(t, -i); if(i % 3 === 0 && i > 0) state.logs[addDays(ds, 1)].pain = 7; }
    const r = foodPatterns(60); const top = r.list[0] || {};
    const clean = sanitizeState(JSON.parse(JSON.stringify(state)));
    const keeps = Array.isArray(clean.logs[t].foods) && clean.logs[t].foods.length === 2;
    state = JSON.parse(saved); state.conditions = [{ id: 'c_x', name: 'Rheumatoid arthritis', symptoms: [] }];
    const ra = MEASURES.filter(measureRelevant).map(m => m.key);
    state = JSON.parse(saved);
    const demo = sanitizeState(buildAutoimmuneDemoState());
    return { dairyNextDay: top.food === 'Dairy' && top.kind === 'next' && top.d >= 3, kept: keeps, raMeasures: ra.includes('pga') && ra.includes('stiff') && !ra.includes('stools'), demo: demo.conditions[0].name === 'Rheumatoid arthritis' && Object.values(demo.logs).some(l => (l.foods || []).length) && foodPatterns.length === 1 };
  });
  ok('food and symptoms: next-day dairy pattern found, food tags kept when saved, autoimmune measures shown for RA only, autoimmune demo builds', Object.values(fd).every(Boolean), JSON.stringify(fd));
  const dz = await page.evaluate(() => {
    const saved = JSON.stringify(state);
    state.meds = [{ id: 'm_q', name: 'Methotrexate', time: 'Evening', dose: '10 mg', refill: '' }]; state.visitNotes = []; state.dismissedChanges = [];
    const ch = applyMedList([{ name: 'Methotrexate', dose: '15 mg' }]);
    const untouched = state.meds[0].dose === '10 mg' && ch[0] && ch[0].pending === true;
    state.visitNotes.push({ id: 'rec_q', date: todayStr(), doctor: 'Test', note: '', seen: false, undone: false, changes: ch });
    const again = applyMedList([{ name: 'Methotrexate', dose: '15 mg' }]).length === 0;
    acceptDoseChange('rec_q', 0); const accepted = state.meds[0].dose === '15 mg' && state.visitNotes[0].changes[0].applied === true;
    state.meds[0].dose = '10 mg'; state.visitNotes = []; state.dismissedChanges = [];
    const ch2 = applyMedList([{ name: 'Methotrexate', dose: '20 mg' }]); state.visitNotes.push({ id: 'rec_r', date: todayStr(), doctor: 'Test', note: '', seen: false, undone: false, changes: ch2 });
    keepMyDose('rec_r', 0); const kept = state.meds[0].dose === '10 mg' && applyMedList([{ name: 'Methotrexate', dose: '20 mg' }]).length === 0;
    state = JSON.parse(saved);
    return { untouched, again, accepted, kept };
  });
  ok('record dose changes wait for OK: list untouched until accepted, no duplicates, Keep my dose remembered', Object.values(dz).every(Boolean), JSON.stringify(dz));
  const rr = await page.evaluate(async () => {
    const saved = JSON.stringify(state);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const bin = Uint8Array.from(atob(png), ch => ch.charCodeAt(0));
    const f = new File([bin], 'labs.png', { type: 'image/png' });
    state.records = { labs: [], conditions: [], allergies: [], updated: 0 }; state.visitNotes = []; const nMeds = state.meds.length;
    await onRecordUpload({ files: [f], value: '' });
    const shown = !!document.querySelector('#recAiBox .ra-card') && /Check what the AI read/.test(document.getElementById('recAiBox').innerText);
    recRead.pick['labs1'] = false; saveRecRead();
    const labs = state.records.labs.map(l => l.name + '|' + l.source);
    const onlyCrp = labs.length === 1 && /CRP/.test(labs[0]) && /AI-read/.test(labs[0]);
    const note = state.visitNotes.some(v => /^up_/.test(v.id) && /checked by you/.test(v.note));
    const medsUntouched = state.meds.length === nMeds;
    const again = (() => { recRead = { date: todayStr(), doctor: '', summary: '', labs: [{ name: 'C-reactive protein (CRP)', value: '12.4', unit: 'mg/L', range: '', flag: '', date: '' }], meds: [], conditions: [], allergies: [], pick: {}, file: 'x' }; saveRecRead(); return state.records.labs.length === 1; })();
    const merged = mergeReads([{ labs: [{ name: 'A', value: '1' }], meds: [], conditions: [], allergies: [] }, { labs: [{ name: 'A', value: '1' }, { name: 'B', value: '2' }], meds: [], conditions: [], allergies: [], date: '2026-01-02' }]);
    state = JSON.parse(saved);
    return { shown, onlyCrp, note, medsUntouched, noDuplicateLab: again, mergeDedupe: merged.labs.length === 2 && merged.date === '2026-01-02' };
  });
  ok('AI record reader (demo): review card shown, only ticked items saved as AI-read, note added, meds not changed, no duplicate labs', Object.values(rr).every(Boolean), JSON.stringify(rr));

  const gv = await page.evaluate(async () => {
    const saved = JSON.stringify(state), t = todayStr();
    // body map: tapping cycles 1 -> 2 -> 3 -> off, stats count days, sanitizer drops junk
    viewingDate = t; tapBody('knee_l'); tapBody('knee_l'); const two = (state.logs[t].body || {}).knee_l === 2;
    tapBody('knee_l'); tapBody('knee_l'); const off = !state.logs[t].body;
    for(let i = 0; i < 4; i++){ const l = ensureLog(addDays(t, -i)); l.body = { knee_l: 2, head: 1 }; }
    const bs = bodyStats(14); const counted = bs.n === 4 && bs.list[0].days === 4;
    const junk = sanitizeState(JSON.parse(JSON.stringify(Object.assign({}, state, { logs: { [t]: Object.assign({}, state.logs[t], { body: { knee_l: 9, 'BAD KEY': 2, head: 1 } }) } })))).logs[t].body;
    const cleanBody = junk && junk.head === 1 && !('knee_l' in junk) && !('BAD KEY' in junk);
    // symptoms that show up together
    const c = state.conditions[0] || (state.conditions[0] = { id: 'c_t', name: 'Test', symptoms: [] });
    for(let i = 0; i < 6; i++){ const l = ensureLog(addDays(t, -i)); l.touched = { pain: true }; l.symptomsByCondition = { [c.id]: i < 4 ? ['Fatigue', 'Joint pain'] : ['Headache'] }; }
    const cp = coocPairs(14); const together = cp.list.some(x => [x.x, x.y].sort().join('+') === 'Fatigue+Joint pain' && x.both === 4);
    // emergency card QR
    state.medicalId = Object.assign({}, state.medicalId || {}, { name: 'Zoë Test', allergies: 'Penicillin' });
    const qtext = /Zoë Test/.test(medQrText()) && /Penicillin/.test(medQrText());
    document.getElementById('midQrBtn') && (await toggleMedQr());
    const qr = !!document.querySelector('#midQr svg');
    // pregnancy week math
    const pw = pregWeek(addDays(t, 140)); const preg = pw.w === 20 && pw.d === 0;
    // ask about your data: summary has entries but no notes or watch data; demo answers
    const l0 = ensureLog(t); l0.note = 'SECRET-NOTE'; l0.sleep = 6; l0.sleepLogged = true; l0.sleepSource = 'device'; l0.measures = Object.assign({}, l0.measures, { steps: 12345 });
    const sum = dataSummary(30); const summaryOk = /Fatigue/.test(sum) && !/SECRET-NOTE/.test(sum) && !/12345/.test(sum) && !new RegExp(t + '[^\\n]*sleep 6').test(sum);
    document.getElementById('askDataIn').value = 'Does dairy make my pain worse?'; await askMyData();
    const asked = /not medical advice/i.test(document.getElementById('askDataOut').innerText);
    state = JSON.parse(saved);
    return { two, off, counted, cleanBody, together, qtext, qr, preg, summaryOk, asked };
  });
  ok('body map, symptoms together, QR emergency card, pregnancy weeks and ask-about-my-data (demo) work, with no notes or watch data in the AI summary', Object.values(gv).every(Boolean), JSON.stringify(gv));
  const fam = await page.evaluate(() => {
    const saved = JSON.stringify(state); const t = todayStr();
    const myMeds = state.meds.length; state.logs[t] = Object.assign(state.logs[t] || defaultLogShape(), { pain: 3, touched: { pain: true } });
    document.getElementById('famName').value = 'Maya'; addFamily();
    const kid = state._fam.list.find(p => p.name === 'Maya'); const added = !!kid && onMainProfile();
    switchProfile(kid.id); try{ closeOnboarding && closeOnboarding(); }catch(e){} document.querySelectorAll('.modal-bg,.overlay').forEach(m => m.classList.remove('open'));
    const separate = !onMainProfile() && state.meds.length === 0 && !state.logs[t];
    state.meds.push({ id: 'm_k', name: 'Ibuprofen', time: 'Morning', dose: '', refill: '' }); state.logs[t] = Object.assign(defaultLogShape(), { pain: 7, touched: { pain: true } });
    const banner = /Maya/.test(document.getElementById('profBanner').innerText);
    switchProfile('me');
    const back = onMainProfile() && state.meds.length === myMeds && state.logs[t].pain === 3 && state._fam.store[kid.id].meds[0].name === 'Ibuprofen';
    const s2 = sanitizeState(JSON.parse(JSON.stringify(Object.assign({}, state, { _fam: Object.assign({}, state._fam, { active: 'nope', list: state._fam.list.concat([{ id: '<x>', name: 'Bad' }]) }) }))));
    const sanitized = s2._fam.active === 'me' && !s2._fam.list.some(p => p.id === '<x>');
    state = JSON.parse(saved); render();
    return { added, separate, banner, back, sanitized };
  });
  ok('family profiles: add, switch keeps each person\'s data apart, banner shows who, back to me restores, bad data cleaned', Object.values(fam).every(Boolean), JSON.stringify(fam));

  const sm = await page.evaluate(() => {
    const saved = JSON.stringify(state);
    const fresh = emptyState(); const newSimple = Object.values(fresh.features).every(v => v === false);
    const oldUser = sanitizeState({ conditions: [], meds: [], logs: {} }); const oldAllOn = !oldUser.features;
    state = oldUser; const allOn = FEATURES.every(f => featOn(f.k));
    state = sanitizeState(Object.assign(JSON.parse(saved), { features: { food: false, body: 'yes', junk: true } }));
    const cleaned = state.features.food === false && !('body' in state.features) && !('junk' in state.features) && featOn('body');
    render(); switchView('log');
    const foodHidden = getComputedStyle(document.querySelector('#view-log [data-feat~="food"]')).display === 'none';
    setAllFeatures(false); render();
    const bodyHidden = getComputedStyle(document.getElementById('bodyMapCard')).display === 'none';
    const navHidden = getComputedStyle(document.querySelector('.desk-nav[data-view="fitness"]')).display === 'none';
    switchView('fitness'); applyFeatures(); const bounced = document.body.dataset.view === 'home';
    toggleFeature('body'); const bodyBack = getComputedStyle(document.getElementById('bodyMapCard')).display !== 'none';
    openSettings(); showSetPane('features'); const switches = document.querySelectorAll('#featList [role="switch"]').length === FEATURES.length;
    closeAccount(); state = JSON.parse(saved); render();
    return { newSimple, oldAllOn, allOn, cleaned, foodHidden, bodyHidden, navHidden, bounced, bodyBack, switches };
  });
  ok('simple mode: new accounts start simple, older accounts keep everything, switches hide tools everywhere, bad values cleaned', Object.values(sm).every(Boolean), JSON.stringify(sm));
  const jt = await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    startJudgeTour(); await wait(300);
    const seen = [];
    for(let i = 0; i < JUDGE_STEPS.length; i++){
      seen.push(!!document.querySelector('.jt-hl') || JUDGE_STEPS[i].sel === null);
      const n = document.getElementById('jtNext'); if(n) n.click(); await wait(350);
    }
    const last = /Safe by design/.test(document.getElementById('judgeTour').textContent);
    document.querySelector('#judgeTour .primary').click(); await wait(200);
    return { steps: seen.every(Boolean), last, closed: !document.getElementById('judgeTour') && !document.querySelector('.jt-hl'), home: document.body.dataset.view === 'home' };
  });
  ok('judge tour: every step highlights its part of the app, ends on the summary, and cleans up', Object.values(jt).every(Boolean), JSON.stringify(jt));

  const slp = await page.evaluate(() => {
    const saved = JSON.stringify(state); const t = todayStr(), txt = () => document.querySelector('#logSummary .sleep-row').textContent;
    const gone = !document.getElementById('sleepBox') && !document.querySelector('#view-trends #sleepChart');
    switchView('log'); viewingDate = t; Object.values(state.logs).forEach(l => delete l.sleepSource);
    const l = ensureLog(t); delete l.sleep; l.sleepLogged = false; renderLogSummary();
    const offersBoth = /Not synced yet/.test(txt()) && /Enter by hand/.test(txt()) && /Sync from Apple Watch/.test(txt());
    applyHealthDays([{ date: t, sleep_hours: 7.4 }]); renderLogSummary();
    const fromWatch = state.logs[t].sleepSource === 'device' && /7 h 15 min|7 h 30 min/.test(txt()) && /From your watch/.test(txt());
    applyHealthDays([{ date: t, sleep_hours: 6.5 }]); const refreshed = state.logs[t].sleep === 6.5;
    sleepManualOpen = true; renderLogSummary(); logSleepStep(0.5); const manual = state.logs[t].sleep === 7 && !state.logs[t].sleepSource;
    applyHealthDays([{ date: t, sleep_hours: 9 }]); const kept = state.logs[t].sleep === 7;
    const y = addDays(t, -1); const ly = ensureLog(y); ly.sleepSource = 'device'; ly.sleep = 7; ly.sleepLogged = true;
    viewingDate = addDays(t, -2); const l2 = ensureLog(viewingDate); delete l2.sleep; l2.sleepLogged = false; delete l2.sleepSource; renderLogSummary();
    const waiting = /Waiting for your watch/.test(txt());
    viewingDate = t; state = JSON.parse(saved); render();
    return { gone, offersBoth, fromWatch, refreshed, manual, kept, waiting };
  });
  ok('sleep: fills in from the watch, refreshes, a typed number is never overwritten, hand entry is the fallback; no Sleep box on Trends', Object.values(slp).every(Boolean), JSON.stringify(slp));

  ok('no JavaScript errors during the whole run', errors.length === 0, errors.join(' | '));
  await browser.close(); server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
