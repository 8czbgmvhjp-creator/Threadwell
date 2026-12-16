/* Beyond Today service worker: lets the app open with no connection.
   Supabase requests are never cached; only the app page and the Supabase script are. */
const CACHE = 'threadwell-shell-v6';
const V = '20261216g'; // must match the ?v= in index.html
const SHELL = ['./', './index.html', './style.css?v=' + V, './app.js?v=' + V, './vendor/qrcode.js', './fonts/bricolage.woff2', './fonts/atkinson.woff2'];
const CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0';

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const u of SHELL) { try { await c.add(u); } catch (_) {} }
    try { await c.put(CDN, await fetch(CDN, { mode: 'no-cors' })); } catch (_) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The doctor page is separate: never cache it or let it replace the saved app page.
  if (url.origin === self.location.origin && /\/doctor(\.html)?$/.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    // Newest page when online (so updates arrive), saved copy when offline.
    e.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(async () => (await caches.match('./index.html')) || (await caches.match('./')))
    );
    return;
  }
  if (req.url === CDN || url.origin === self.location.origin) {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res; }))
    );
  }
});

// Notification buttons (Android and Wear OS) save a check-in without opening the app.
function kvGet(k){
  return new Promise(res => {
    try{
      const rq = indexedDB.open('bt-sw', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
      rq.onsuccess = () => { try{ const g = rq.result.transaction('kv').objectStore('kv').get(k); g.onsuccess = () => res(g.result || null); g.onerror = () => res(null); }catch(e){ res(null); } };
      rq.onerror = () => res(null);
    }catch(e){ res(null); }
  });
}
function localDay(){ const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
async function sendCheckIn(log){
  const dev = await kvGet('device');
  if(!dev || !/^mct_[0-9a-f]{48}$/.test(dev.token || '') || !/^https:\/\/[a-z0-9.-]+\.supabase\.co\//.test(dev.url || '')) return false;
  try{
    const r = await fetch(dev.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + dev.token }, body: JSON.stringify({ log: Object.assign({ date: localDay(), source: 'notification' }, log) }) });
    return r.ok;
  }catch(e){ return false; }
}
const ACTIONS = { 'pain-low': { pain: 2 }, 'pain-high': { pain: 7 } };

self.addEventListener('notificationclick', e => {
  const n = e.notification, data = n.data || {};
  n.close();
  if(e.action && (ACTIONS[e.action] || e.action === 'taken')){
    const log = e.action === 'taken' ? { meds_slot: data.slot } : ACTIONS[e.action];
    e.waitUntil((async () => {
      const ok = await sendCheckIn(log);
      await self.registration.showNotification(ok ? 'Saved ✓' : 'Not saved', { body: ok ? 'It will be in Beyond Today next time you open it.' : 'Open Beyond Today to log it instead.', tag: 'checkin-result' });
    })());
    return;
  }
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) return c.focus(); }
    if (clients.openWindow) return clients.openWindow('./');
  })());
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) {}
  const opts = { body: d.body || '', tag: d.tag || 'reminder', data: d.data || {} };
  if (Array.isArray(d.actions)) opts.actions = d.actions.slice(0, 2).filter(a => a && typeof a.action === 'string' && typeof a.title === 'string');
  e.waitUntil(self.registration.showNotification(d.title || 'Beyond Today', opts));
});
