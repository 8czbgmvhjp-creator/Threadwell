import { build } from 'esbuild';
import fs from 'fs';
const src = fs.readFileSync('shared.ts','utf8') + '\n' + fs.readFileSync('connect_main.ts','utf8') + '\nexport { pullClinical, labRow, cfg };';
const r = await build({ stdin: { contents: src, loader: 'ts' }, write: false, format: 'esm' });
const envs = { EPIC_ENV: 'production', EPIC_CLIENT_ID: 'e', EPIC_PRIVATE_KEY: 'k', EPIC_FHIR_BASE: 'https://h.example/api/FHIR/R4', ORACLE_CLIENT_ID: 'o', ECW_CLIENT_ID: 'c', ECW_CLINICAL: '1' };
globalThis.Deno = { env: { get: (k) => envs[k] }, serve: () => {} };
const createClient = () => ({});
const m = await import('data:text/javascript,' + encodeURIComponent('const createClient=()=>({});\n' + r.outputFiles[0].text));
let fails = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };
const B = 'https://h.example/api/FHIR/R4';
const bundle = (rs, next) => ({ resourceType: 'Bundle', entry: rs.map(resource => ({ resource })), link: next ? [{ relation: 'next', url: next }] : [] });
const routes = {
  Observation: bundle([
    { resourceType: 'Observation', status: 'final', code: { text: 'Hemoglobin A1c' }, effectiveDateTime: '2026-10-01T10:00:00Z', valueQuantity: { value: 7.4, unit: '%' }, referenceRange: [{ high: { value: 5.6 } }] },
    { resourceType: 'Observation', status: 'final', code: { coding: [{ display: 'Potassium' }] }, effectiveDateTime: '2026-09-01', valueQuantity: { value: 3.1, unit: 'mmol/L' }, interpretation: [{ coding: [{ code: 'L' }] }] },
    { resourceType: 'Observation', status: 'entered-in-error', code: { text: 'Bad' }, effectiveDateTime: '2026-09-01', valueQuantity: { value: 1 } },
    { resourceType: 'Observation', status: 'final', code: { text: 'Hemoglobin A1c' }, effectiveDateTime: '2026-10-01T10:00:00Z', valueQuantity: { value: 7.4, unit: '%' } },
  ], 'https://evil.example/next'),
  Condition: bundle([{ resourceType: 'Condition', code: { text: 'Type 2 diabetes mellitus' }, clinicalStatus: { coding: [{ code: 'active' }] }, onsetDateTime: '2020-03-02' },
                     { resourceType: 'Condition', code: { text: 'Old thing' }, verificationStatus: { coding: [{ code: 'refuted' }] } }]),
  AllergyIntolerance: null, // 403 -> optional
};
globalThis.fetch = async (url) => {
  const u = new URL(url); if (u.origin !== 'https://h.example') throw new Error('fetched off-origin ' + url);
  const t = u.pathname.split('/').pop(); const b = routes[t];
  if (!b) return new Response('forbidden', { status: 403 });
  return new Response(JSON.stringify(b), { status: 200 });
};
const c = await m.pullClinical(B, 'p1', 'tok', 'epic');
ok('labs parsed + deduped + error removed', c.labs.length === 2);
ok('A1c high flag from range', c.labs.find(l => l.name === 'Hemoglobin A1c')?.flag === 'high');
ok('potassium low flag from interpretation', c.labs.find(l => l.name === 'Potassium')?.flag === 'low');
ok('labs newest first', c.labs[0].date === '2026-10-01');
ok('conditions filter refuted', c.conditions.length === 1 && c.conditions[0].since === '2020-03-02');
ok('allergies 403 -> empty, sync continues', Array.isArray(c.allergies) && c.allergies.length === 0);
globalThis.fetch = async () => new Response('', { status: 401 });
let threw = ''; try { await m.pullClinical(B, 'p1', 'tok', 'epic'); } catch (e) { threw = e.message; }
ok('401 still bubbles for token refresh', threw === 'unauthorized');
ok('clinical scopes off by default', !m.cfg('oracle').scopes.includes('Observation.read') && !m.cfg('epic').scopes.includes('Observation.read'));
ok('clinical scopes on with P_CLINICAL=1', m.cfg('ecw').scopes.includes('patient/Observation.read patient/Condition.read patient/AllergyIntolerance.read'));
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
