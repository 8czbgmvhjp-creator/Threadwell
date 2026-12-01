import { build } from 'esbuild';
const r = await build({ entryPoints: ['shared.ts'], bundle: false, write: false, format: 'esm', loader: { '.ts': 'ts' } });
let code = r.outputFiles[0].text + '\nexport { parseDirectory, searchProviders, vendorOf, cfg, configured, withPractice, findProvider, directoryFor, VENDORS };';
const envs = { EPIC_ENV: 'production', EPIC_CLIENT_ID: 'e', EPIC_PRIVATE_KEY: 'k', EPIC_FHIR_BASE: 'https://epicproxy.et0798.epichosted.com/APIProxyPRD/api/FHIR/R4', MEDICARE_CLIENT_ID: 'm', MEDICARE_CLIENT_SECRET: 's', VA_CLIENT_ID: 'v', VA_ENV: 'sandbox', ORACLE_CLIENT_ID: 'o' };
globalThis.Deno = { env: { get: (k) => envs[k] } };
const m = await import('data:text/javascript,' + encodeURIComponent(code));
let fails = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };
// Epic shape: name on Endpoint + contained org
const epic = JSON.stringify({ resourceType: 'Bundle', entry: [{ resource: { resourceType: 'Endpoint', id: 'a', status: 'active', name: 'Duke Health', address: 'https://health-apis.duke.edu/FHIR/api/FHIR/R4/', contained: [{ resourceType: 'Organization', name: 'Duke Health' }] } }] });
let l = m.parseDirectory(epic, 'epic'); ok('epic parse', l.length === 1 && l[0].base === 'https://health-apis.duke.edu/FHIR/api/FHIR/R4' && l[0].name === 'Duke Health');
// Oracle shape: Organization -> Endpoint ref, address on org
const oracle = JSON.stringify({ resourceType: 'Bundle', entry: [
  { resource: { resourceType: 'Organization', id: 'O-1', name: 'Mercy Hospital', address: [{ city: 'Springfield', state: 'MO' }], endpoint: [{ reference: 'Endpoint/x1' }] } },
  { resource: { resourceType: 'Endpoint', id: 'x1', status: 'active', address: 'https://fhir-myrecord.cerner.com/r4/abc/' } }] });
l = m.parseDirectory(oracle, 'oracle'); ok('oracle parse', l.length === 1 && l[0].name === 'Mercy Hospital' && l[0].place === 'Springfield, MO' && l[0].base.endsWith('/r4/abc'));
// NextGen: many orgs, one endpoint, NDJSON content type but single line JSON
const ng = JSON.stringify({ resourceType: 'Bundle', entry: [
  { resource: { resourceType: 'Endpoint', id: 'nextgen-base-endpoint-1', status: 'active', address: 'https://fhir.nextgen.com/nge/prod/fhir-api-r4/fhir/r4' } },
  { resource: { resourceType: 'Organization', id: 'o1', name: 'Child Neurology Consultants Of Austin', active: true, address: [{ city: 'Austin', state: 'TX' }], endpoint: [{ reference: 'Endpoint/nextgen-base-endpoint-1' }] } },
  { resource: { resourceType: 'Organization', id: 'o2', name: 'Raleigh Family Practice', endpoint: [{ reference: 'Endpoint/nextgen-base-endpoint-1' }] } }] });
l = m.parseDirectory(ng, 'nextgen'); ok('nextgen parse 2 orgs same base', l.length === 2 && new Set(l.map(x => x.base)).size === 1);
// Veradigm NDJSON: multiple lines
const vd = [1, 2].map(i => JSON.stringify({ resourceType: 'Endpoint', id: 'e' + i, status: 'active', name: 'Practice ' + i, address: 'https://fhir.fhirpoint.open.allscripts.com/fhirroute/open/1000' + i })).join('\n');
l = m.parseDirectory(vd, 'veradigm'); ok('veradigm ndjson parse', l.length === 2);
// search ranking
const list = [...m.parseDirectory(epic, 'epic'), ...m.parseDirectory(oracle, 'oracle'), ...m.parseDirectory(ng, 'nextgen')];
let s = m.searchProviders(list, 'duke'); ok('search duke', s[0]?.name === 'Duke Health');
s = m.searchProviders(list, 'austin'); ok('search by city', s[0]?.name.includes('Austin'));
s = m.searchProviders(list, 'oracle'); ok('search by company label', s[0]?.vendor === 'oracle');
ok('empty query', m.searchProviders(list, '  ').length === 0);
// vendor detection & config
ok('vendorOf cerner', m.vendorOf('https://fhir-myrecord.cerner.com/r4/abc') === 'oracle');
ok('vendorOf epic default', m.vendorOf('https://epicproxy.et0798.epichosted.com/APIProxyPRD/api/FHIR/R4') === 'epic');
ok('vendorOf spoof', m.vendorOf('https://cerner.com.evil.io/x') === 'epic');
ok('medicare cfg', m.configured(m.cfg('medicare')) && m.cfg('medicare').base === 'https://api.bluebutton.cms.gov/v2/fhir' && m.cfg('medicare').kind === 'claims');
ok('va sandbox base', m.cfg('va').base === 'https://sandbox-api.va.gov/services/fhir/v0/r4' && m.cfg('va').pem === 'k');
ok('oracle public auth, configured with just client id', m.cfg('oracle').auth === 'public' && m.configured(m.cfg('oracle')));
ok('medicare secret auth', m.cfg('medicare').auth === 'secret');
ok('va key auth (reuses epic key)', m.cfg('va').auth === 'key' && m.configured(m.cfg('va')));
ok('epic key auth', m.cfg('epic').auth === 'key');
ok('epic cfg unchanged', m.cfg('epic').clientId === 'e' && m.cfg().base.includes('et0798'));
ok('athena practice param', m.withPractice('https://x/y?patient=1', 'athena', 'a-195900.E-1').includes('ah-practice=Organization%2Fa-1.Practice-195900'));
ok('no practice param for epic', m.withPractice('https://x/y', 'epic', 'a-1.E-1') === 'https://x/y');
// unconfigured vendor directory hidden; single-entry vendors listed
ok('nextgen hidden (no client id)', (await m.directoryFor('nextgen')).length === 0);
const med = await m.directoryFor('medicare'); ok('medicare listed', med.length === 1 && med[0].name.startsWith('Medicare'));
const va = await m.directoryFor('va'); ok('va listed', va.length === 1);
ok('findProvider medicare', (await m.findProvider('medicare', 'https://api.bluebutton.cms.gov/v2/fhir/'))?.vendor === 'medicare');
ok('findProvider rejects unknown base', (await m.findProvider('medicare', 'https://evil.example/fhir')) === null);
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
