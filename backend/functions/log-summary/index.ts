import { createClient } from 'jsr:@supabase/supabase-js@2';

// Saves an hourly count of server errors from Supabase's logs into public.log_summary.
// Supabase keeps only about 24 hours of logs on this plan, so this runs every 6 hours
// (pg_cron job "log-summary-6h") and always re-reads the last 23 full hours. Overlapping
// runs are safe: each hour's count is only ever raised, never lowered.
// Needs the edge function secret LOGS_ACCESS_TOKEN (a Supabase access token that can read logs).

export const ERROR_SQL = `
select toStartOfHour(timestamp) as hour, source,
  multiIf(
    source = 'function_edge_logs', concat(toString(log_attributes['response.status_code']), ' ', toString(log_attributes['request.pathname'])),
    source = 'edge_logs', concat(toString(log_attributes['response.status_code']), ' ', toString(log_attributes['request.path'])),
    source = 'postgres_logs', concat(toString(log_attributes['parsed.error_severity']), ' [', toString(log_attributes['parsed.application_name']), '] ', substring(event_message, 1, 160)),
    concat(toString(log_attributes['level']), ': ', substring(event_message, 1, 160))) as what,
  count(*) as n, min(timestamp) as first_at, max(timestamp) as last_at
from logs
where (source = 'function_edge_logs' and toInt32OrZero(toString(log_attributes['response.status_code'])) >= 500)
   or (source = 'edge_logs' and toInt32OrZero(toString(log_attributes['response.status_code'])) >= 500)
   or (source = 'postgres_logs' and toString(log_attributes['parsed.error_severity']) in ('ERROR', 'FATAL', 'PANIC'))
   or (source = 'function_logs' and toString(log_attributes['level']) in ('error', 'fatal'))
   or (source = 'auth_logs' and (toString(log_attributes['level']) in ('error', 'fatal') or positionCaseInsensitive(event_message, '"level":"error"') > 0))
group by hour, source, what
union all
select toStartOfHour(timestamp) as hour, source, '(all events)' as what,
  count(*) as n, min(timestamp) as first_at, max(timestamp) as last_at
from logs
group by hour, source
limit 5000`;

// Window: from the start of the hour 23 hours ago until now (always under the 24-hour API limit).
export function windowFor(now: Date) {
  const start = new Date(now.getTime() - 23 * 3600e3);
  start.setUTCMinutes(0, 0, 0);
  return { start: start.toISOString(), end: now.toISOString() };
}

// ClickHouse returns "2026-12-27 21:00:00" or "2026-12-27T21:00:00.000000" in UTC, with no zone.
export function toIso(t: unknown): string | null {
  if (t === null || t === undefined || t === '') return null;
  if (typeof t === 'number') return new Date(t > 1e14 ? t / 1000 : t).toISOString();
  const s = String(t).trim().replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function toRows(result: any[]) {
  const rows: { hour: string; source: string; what: string; n: number; first_at: string | null; last_at: string | null }[] = [];
  for (const r of result || []) {
    const hour = toIso(r && r.hour);
    const n = Number(r && r.n);
    if (!hour || !r.source || !Number.isFinite(n) || n < 0) continue;
    rows.push({ hour, source: String(r.source).slice(0, 60), what: String(r.what ?? '').slice(0, 300), n: Math.round(n), first_at: toIso(r.first_at), last_at: toIso(r.last_at) });
  }
  return rows;
}

// Only start the server under Deno (the edge runtime); tests import the helpers above in Node.
if (typeof (globalThis as any).Deno !== 'undefined' && typeof (globalThis as any).Deno.serve === 'function') {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const ref = new URL(Deno.env.get('SUPABASE_URL')!).hostname.split('.')[0];

  const finish = async (ok: boolean, w: { start: string; end: string }, saved: number, note: string, status = 200) => {
    try { await admin.from('log_summary_runs').insert({ ok, window_start: w.start, window_end: w.end, rows_saved: saved, note: note.slice(0, 500) }); } catch (_) { /* best effort */ }
    if (!ok) { try { await admin.from('error_log').insert({ user_id: null, kind: 'log-summary', message: note.slice(0, 500), page: 'log-summary' }); } catch (_) { /* best effort */ } }
    return Response.json({ ok, saved, note }, { status });
  };

  Deno.serve(async (req) => {
    const { data: cfg } = await admin.from('push_config').select('cron_secret').eq('id', 1).single();
    if (!cfg || !cfg.cron_secret || req.headers.get('x-cron-secret') !== cfg.cron_secret) return new Response('forbidden', { status: 403 });

    const w = windowFor(new Date());
    const token = Deno.env.get('LOGS_ACCESS_TOKEN');
    if (!token) return finish(false, w, 0, 'LOGS_ACCESS_TOKEN secret is not set, so logs could not be read', 500);

    const url = new URL(`https://api.supabase.com/v1/projects/${ref}/analytics/endpoints/logs`);
    url.searchParams.set('sql', ERROR_SQL);
    url.searchParams.set('iso_timestamp_start', w.start);
    url.searchParams.set('iso_timestamp_end', w.end);
    let body: any;
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      const text = await res.text();
      if (!res.ok) return finish(false, w, 0, `logs API answered ${res.status}: ${text.slice(0, 200)}`, 502);
      body = JSON.parse(text);
    } catch (e) { return finish(false, w, 0, 'could not reach the logs API: ' + String(e).slice(0, 200), 502); }
    if (body && body.error) return finish(false, w, 0, 'logs query failed: ' + JSON.stringify(body.error).slice(0, 300), 502);

    const rows = toRows(body && body.result);
    if (rows.length) {
      const { error } = await admin.rpc('save_log_summary', { p_rows: rows });
      if (error) return finish(false, w, 0, 'could not save: ' + error.message, 500);
    }
    return finish(true, w, rows.length, rows.length ? 'saved' : 'no log events in window');
  });
}
