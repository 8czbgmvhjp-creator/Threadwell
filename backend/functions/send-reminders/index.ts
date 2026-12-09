import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const SLOTS = ['Morning', 'Afternoon', 'Evening'];
const mins = (t: string) => { const p = t.split(':'); return +p[0] * 60 + +p[1]; };
const logErr = async (user_id: string | null, kind: string, message: string) => { try { await admin.from('error_log').insert({ user_id, kind, message: String(message).slice(0, 500), page: 'send-reminders' }); } catch (_) { /* never break reminders because logging failed */ } };

function localNow(tz: string) {
  let f: Intl.DateTimeFormat;
  try { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch { f = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  const p: Record<string, string> = {}; f.formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { day: `${p.year}-${p.month}-${p.day}`, cur: +p.hour * 60 + +p.minute };
}

// Push any new server health problems to the app admin's own device(s). Each problem is sent once.
async function alertAdmin(subs: any[]) {
  try {
    const { data: adm } = await admin.from('app_admin').select('user_id').limit(1);
    const adminId = adm && adm[0] && adm[0].user_id;
    if (!adminId) return;
    const mine = subs.filter(s => s.user_id === adminId);
    if (!mine.length) return;
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    const { data: probs } = await admin.from('error_log').select('id,message').eq('kind', 'health').gte('at', since).order('at', { ascending: true }).limit(5);
    for (const p of (probs || [])) {
      const day = new Date().toISOString().slice(0, 10);
      const { error } = await admin.from('push_sent').insert({ user_id: adminId, day, key: 'health-' + p.id });
      if (error) continue; // already alerted (or could not record: stay quiet rather than spam)
      for (const s of mine) {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'Beyond Today: needs a look', body: String(p.message).slice(0, 140), tag: 'health' }), { TTL: 6 * 3600 }); } catch (_) { /* a dead device is cleaned up by normal reminders */ }
      }
    }
  } catch (_) { /* alerts must never break reminders */ }
}

Deno.serve(async (req) => {
  const { data: cfg } = await admin.from('push_config').select('public_key,private_key,cron_secret').eq('id', 1).single();
  if (!cfg || req.headers.get('x-cron-secret') !== cfg.cron_secret) return new Response('forbidden', { status: 403 });
  webpush.setVapidDetails('https://mycaretimeline.appmedical.workers.dev', cfg.public_key, cfg.private_key);

  const url = new URL(req.url);
  if (url.searchParams.get('selftest') === '1') {
    // Diagnostic: encrypt a payload for a made-up device. A network error means encryption and signing worked.
    try {
      await webpush.sendNotification({ endpoint: 'https://push.invalid/x', keys: { p256dh: 'BKYiZq20qyTeIJtdfq8wFsDA7EdGQ0juAmn8ne4acQD4ULy0hijyd7QSjs-Ls1DZ99NvSYeNiAGLwWBqQvoLLQ0', auth: 'a5R3-uJ0rsrhdtk96lE-Fw' } }, JSON.stringify({ title: 't', body: 'b' }), { TTL: 60 });
      return Response.json({ selftest: 'sent?' });
    } catch (e: any) { return Response.json({ selftest: 'error', name: e && e.name, code: e && e.code, message: String(e && e.message).slice(0, 200), status: e && e.statusCode }); }
  }

  const { data: subs, error: subsErr } = await admin.from('push_subs').select('endpoint,user_id,p256dh,auth,tz');
  if (subsErr) { await logErr(null, 'reminder-run', 'could not read subscriptions: ' + subsErr.message); return Response.json({ ok: false }, { status: 500 }); }
  if (!subs || !subs.length) return Response.json({ ok: true, subs: 0, sent: 0 });
  await alertAdmin(subs);
  const ids = [...new Set(subs.map(s => s.user_id))];
  const { data: rows, error: rowsErr } = await admin.from('tracking_data').select('user_id,data').in('user_id', ids);
  if (rowsErr) { await logErr(null, 'reminder-run', 'could not read data: ' + rowsErr.message); return Response.json({ ok: false }, { status: 500 }); }
  const byUser = new Map((rows || []).map(r => [r.user_id, r.data || {}]));
  let sent = 0, errors = 0;

  for (const s of subs) {
    const d: any = byUser.get(s.user_id) || {};
    const r = d.opts && d.opts.remind;
    if (!r || r.on !== true) continue;
    const { day, cur } = localNow(s.tz || 'UTC');
    const log = (d.logs || {})[day];
    const counted = !!log && (log.touched === undefined || log.touched.pain || log.touched.energy || log.touched.mood);
    const due = (t: string) => { if (!/^\d\d:\d\d$/.test(t || '')) return false; const x = cur - mins(t); return x >= 0 && x <= 14; };
    // Buttons show on Android phones and Wear OS watches; iPhone and Apple Watch show the reminder without them.
    const todo: { key: string; title: string; body: string; actions?: { action: string; title: string }[]; data?: Record<string, string> }[] = [];
    if (due(r.daily) && !counted) todo.push({ key: 'daily', title: 'Time to check in', body: 'Tap to log how today is going, or answer right here.', actions: [{ action: 'pain-low', title: 'Pain low' }, { action: 'pain-high', title: 'Pain high' }], data: { kind: 'daily' } });
    if (r.meds !== false) for (const slot of SLOTS) {
      if (!due((r.mTimes || {})[slot])) continue;
      const taken: string[] = (log && log.medsOn) || [];
      const list = (d.meds || []).filter((m: any) => m.time === slot && !taken.includes(m.id)).map((m: any) => String(m.name).slice(0, 40));
      if (list.length) todo.push({ key: slot, title: slot + ' medicines', body: list.join(', '), actions: [{ action: 'taken', title: 'Taken' }], data: { kind: 'meds', slot } });
    }
    for (const t of todo) {
      const { error } = await admin.from('push_sent').insert({ user_id: s.user_id, day, key: t.key });
      if (error) { if (error.code !== '23505') await logErr(s.user_id, 'reminder-db', 'push_sent insert: ' + error.message); continue; } // 23505 = already sent today
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: t.title, body: t.body, tag: t.key, actions: t.actions, data: t.data }), { TTL: 3600 });
        sent++;
      } catch (e: any) {
        errors++;
        if (e && (e.statusCode === 404 || e.statusCode === 410)) { await admin.from('push_subs').delete().eq('endpoint', s.endpoint); await logErr(s.user_id, 'reminder-expired', 'device subscription expired and was removed'); break; }
        await logErr(s.user_id, 'reminder-send', 'status ' + (e && (e.statusCode || e.message)) + ' for ' + t.key);
        console.error('push failed', e && (e.statusCode || e.message));
      }
    }
  }
  const cutoff = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  await admin.from('push_sent').delete().lt('day', cutoff);
  return Response.json({ ok: true, subs: subs.length, sent, errors });
});
