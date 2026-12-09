import { build } from 'esbuild';
import fs from 'fs';
const src = fs.readFileSync('wearable_shared.ts','utf8') + fs.readFileSync('wearable_connect_main.ts','utf8') + '\nexport { pullGoogle, pullOura, cleanDays, prov, ready };';
const r = await build({ stdin: { contents: src, loader: 'ts' }, write: false, format: 'esm' });
const envs = { GOOGLE_HEALTH_CLIENT_ID: 'g', GOOGLE_HEALTH_CLIENT_SECRET: 's' };
globalThis.Deno = { env: { get: k => envs[k] }, serve: () => {} };
const m = await import('data:text/javascript,' + encodeURIComponent('const createClient=()=>({});\n' + r.outputFiles[0].text));
let f = 0; const ok = (n, c, x) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' ' + JSON.stringify(x))); if (!c) f++; };
const resp = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('daily_activity')) return resp({ data: [{ day: '2026-12-01', steps: 8123 }, { day: '2026-12-02', steps: 4000 }] });
  if (u.includes('/sleep?')) return resp({ data: [{ day: '2026-12-02', type: 'long_sleep', total_sleep_duration: 25200, lowest_heart_rate: 52, average_hrv: 61 }, { day: '2026-12-02', type: 'rest', total_sleep_duration: 1800, lowest_heart_rate: 40 }] });
  if (u.includes('/steps/')) return resp({ dataPoints: [
    { steps: { interval: { startTime: '2026-12-02T03:00:00Z', startUtcOffset: '-18000s', endTime: '2026-12-02T04:00:00Z' }, count: '500' } },
    { steps: { interval: { startTime: '2026-12-02T15:00:00Z', startUtcOffset: '-18000s' }, count: 1200 } } ] });
  if (u.includes('daily-resting-heart-rate')) return resp({ dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 12, day: 2 }, beatsPerMinute: 58 } }] });
  if (u.includes('daily-heart-rate-variability')) return resp({ dataPoints: [{ dailyHeartRateVariability: { date: '2026-12-02', averageHeartRateVariabilityMilliseconds: 44.6 } }] }, 403);
  if (u.includes('/sleep/')) return resp({ dataPoints: [{ sleep: { interval: { endTime: '2026-12-02T12:00:00Z', endUtcOffset: '-18000s' }, summary: { minutesAsleep: 420 } } }] });
  return resp({}, 404);
};
const o = m.cleanDays(await m.pullOura('t', 14));
ok('oura steps', o.find(d => d.date === '2026-12-01').steps === 8123, o);
const d2 = o.find(d => d.date === '2026-12-02');
ok('oura sleep sums periods, rhr/hrv from main sleep', d2.sleep_hours === 7.5 && d2.rhr === 52 && d2.hrv === 61, d2);
const g = m.cleanDays(await m.pullGoogle('t', 14));
const g1 = g.find(d => d.date === '2026-12-01'), g2 = g.find(d => d.date === '2026-12-02');
ok('google steps split by local day (UTC-5)', g1 && g1.steps === 500 && g2.steps === 1200, g);
ok('google rhr + sleep; hrv 403 skipped without failing', g2.rhr === 58 && g2.sleep_hours === 7 && g2.hrv === undefined, g2);
globalThis.fetch = async () => resp({}, 401);
let t = ''; try { await m.pullGoogle('t', 14); } catch (e) { t = e.message; }
ok('401 bubbles for refresh', t === 'unauthorized');
ok('only configured providers ready', m.ready(m.prov('google')) && !m.ready(m.prov('oura')));
ok('cleanDays drops junk', m.cleanDays([{ date: 'x', steps: 5 }, { date: '2026-12-01', steps: -3, rhr: 500 }]).length === 0);
console.log(f ? f + ' FAILED' : 'ALL PASS');
