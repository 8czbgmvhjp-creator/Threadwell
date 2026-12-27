// Tests for backend/functions/log-summary (needs `npm i esbuild`). Run from the repo root:
//   node backend/tests/log-summary.test.mjs
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const entry = fileURLToPath(new URL('../functions/log-summary/index.ts', import.meta.url));
// Bundle with the Supabase client left external, then stub it: the server part only runs under Deno (import.meta.main).
const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['jsr:*'] });
const code = r.outputFiles[0].text.replace(/import\s*\{[^}]*\}\s*from\s*["']jsr:[^"']+["'];?/g, 'const createClient = () => { throw new Error("not in tests"); };');
const m = await import('data:text/javascript,' + encodeURIComponent(code));

let fails = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };

// Window: starts on a full hour, 22-23 hours back, always under the API's 24-hour limit.
const now = new Date('2026-12-27T22:41:17.123Z');
const w = m.windowFor(now);
ok('window starts on the hour', w.start === '2026-12-26T23:00:00.000Z');
ok('window ends now', w.end === now.toISOString());
ok('window under 24h', new Date(w.end) - new Date(w.start) < 24 * 3600e3);
for (const t of ['2026-12-27T00:00:00Z', '2026-12-27T00:59:59Z', '2026-02-28T23:30:00Z']) {
  const x = m.windowFor(new Date(t)); const span = new Date(x.end) - new Date(x.start);
  ok('window size ok at ' + t, span >= 22 * 3600e3 && span < 24 * 3600e3);
}

// Timestamps from ClickHouse have no zone and are UTC.
ok('iso T form', m.toIso('2026-12-27T21:00:00') === '2026-12-27T21:00:00.000Z');
ok('iso space form', m.toIso('2026-12-27 21:23:13.499000') === '2026-12-27T21:23:13.499Z');
ok('iso with Z kept', m.toIso('2026-12-27T21:00:00Z') === '2026-12-27T21:00:00.000Z');
ok('iso micros number', m.toIso(1798405019694000) === new Date(1798405019694).toISOString());
ok('iso bad -> null', m.toIso('nope') === null && m.toIso(null) === null && m.toIso('') === null);

// Row shape, from a real logs API answer.
const sample = [
  { first_at: '2026-12-27T21:23:13.499000', hour: '2026-12-27T21:00:00', last_at: '2026-12-27T21:23:13.499000', n: 1, source: 'postgres_logs', what: 'ERROR [mgmt-api] operator is not unique: text || "char"' },
  { first_at: '2026-12-27T21:00:00.079000', hour: '2026-12-27T21:00:00', last_at: '2026-12-27T21:55:00.081000', n: '12', source: 'function_edge_logs', what: '(all events)' },
  { hour: 'garbage', source: 'x', n: 1 },
  { hour: '2026-12-27T21:00:00', source: '', n: 1 },
  { hour: '2026-12-27T21:00:00', source: 'auth_logs', n: -3 },
  null,
];
const rows = m.toRows(sample);
ok('bad rows dropped', rows.length === 2);
ok('row fields', rows[0].hour === '2026-12-27T21:00:00.000Z' && rows[0].source === 'postgres_logs' && rows[0].n === 1 && rows[0].first_at === '2026-12-27T21:23:13.499Z');
ok('string count parsed', rows[1].n === 12);
ok('long text cut', m.toRows([{ hour: '2026-12-27T21:00:00', source: 's', what: 'x'.repeat(1000), n: 1 }])[0].what.length === 300);
ok('empty/undefined result', m.toRows(undefined).length === 0 && m.toRows([]).length === 0);

// The SQL stays read-only and covers every source the weekly check looks at.
const sql = m.ERROR_SQL.toLowerCase();
ok('sql is a select', sql.trim().startsWith('select') && !/\b(insert|update|delete|drop|alter)\b/.test(sql));
for (const s of ['function_edge_logs', 'function_logs', 'postgres_logs', 'auth_logs']) ok('sql covers ' + s, sql.includes(`'${s}'`));
ok('sql has totals row', sql.includes("'(all events)'"));

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
