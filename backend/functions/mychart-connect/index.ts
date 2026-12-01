import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// --- shared helpers for health-record connections (copied into mychart-connect and mychart-callback) ---
// One registry for every health-record company. A company only appears in the hospital search once
// its client ID is set as a Supabase secret, so nothing half-configured is ever shown to patients.
const enc = new TextEncoder();
function b64u(x: ArrayBuffer | Uint8Array): string {
  const a = x instanceof Uint8Array ? x : new Uint8Array(x); let s = "";
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const normBase = (s: unknown) => String(s || "").trim().replace(/\/+$/, "");
const env = (k: string) => (Deno.env.get(k) || "").trim();
const pemOf = (k: string) => (Deno.env.get(k) || "").replace(/\\n/g, "\n");
const REDIRECT = () => env("MYCHART_REDIRECT_URI") || "https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/mychart-callback";
// Labs, problem list and allergies: only requested once that company's app registration includes them
// (set P_CLINICAL=1, e.g. EPIC_CLINICAL=1), because some companies reject a sign-in that asks for unapproved scopes.
const CLINICAL_SCOPES = "patient/Observation.read patient/Condition.read patient/AllergyIntolerance.read";
const withClinical = (scopes: string, P: string) => env(P + "_CLINICAL") === "1" && !scopes.includes("Observation.read") ? scopes + " " + CLINICAL_SCOPES : scopes;
const STD_SCOPES = "openid fhirUser launch/patient offline_access patient/Patient.read patient/MedicationRequest.read patient/DocumentReference.read patient/Binary.read patient/Encounter.read";

type VendorId = "epic" | "athena" | "oracle" | "nextgen" | "veradigm" | "ecw" | "meditech" | "medicare" | "va";
type Provider = { name: string; base: string; vendor: VendorId; place?: string };
type Cfg = {
  vendor: VendorId; label: string; env: string; clientId: string; secret: string; secretMode: "basic" | "post";
  pem: string; kid: string; base: string; redirect: string; scopes: string; kind: "fhir" | "claims";
  auth: "key" | "secret" | "public";
};

// ---------- per-company settings ----------
function epicCfg(): Cfg {
  const sb = (env("EPIC_ENV") || "sandbox") !== "production";
  return {
    vendor: "epic", label: "Epic MyChart", env: sb ? "sandbox" : "production",
    clientId: env(sb ? "EPIC_CLIENT_ID_SANDBOX" : "EPIC_CLIENT_ID") || (sb ? "99f863b4-5ca3-4c5a-9878-70f3ec293db5" : ""),
    secret: "", secretMode: "basic",
    pem: pemOf(sb ? "EPIC_PRIVATE_KEY_SANDBOX" : "EPIC_PRIVATE_KEY"), kid: env(sb ? "EPIC_KEY_ID_SANDBOX" : "EPIC_KEY_ID"),
    base: normBase(sb ? (env("EPIC_FHIR_BASE_SANDBOX") || "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4") : env("EPIC_FHIR_BASE")),
    redirect: REDIRECT(),
    scopes: withClinical(env("EPIC_SCOPES") || "openid fhirUser patient/Patient.read patient/MedicationRequest.read patient/DocumentReference.read patient/Binary.read patient/Encounter.read", "EPIC"),
    kind: "fhir", auth: "key",
  };
}
// Generic settings for the other companies. Secrets per company, with prefix P:
//   P_CLIENT_ID (required), P_CLIENT_SECRET (if they gave one), P_PRIVATE_KEY + P_KEY_ID (optional, else the Epic key is reused),
//   P_ENV ("sandbox"/"preview" for test credentials), P_SCOPES, P_FHIR_BASE, P_DIRECTORY_URL, P_SECRET_MODE ("post").
const VENDORS: Record<Exclude<VendorId, "epic">, { prefix: string; label: string; scopes: string; kind?: "claims";
  prodBase?: string; testBase?: string; directory?: string; single?: string; noSecret?: "public" | "key" }> = {
  athena:   { prefix: "ATHENA", label: "athenahealth", scopes: STD_SCOPES,
              prodBase: "https://api.platform.athenahealth.com/fhir/r4", testBase: "https://api.preview.platform.athenahealth.com/fhir/r4",
              single: "athenahealth (clinics & doctor's offices)" },
  oracle:   { prefix: "ORACLE", label: "Oracle Health", scopes: STD_SCOPES, noSecret: "public",
              directory: "https://raw.githubusercontent.com/oracle-samples/ignite-endpoints/refs/heads/main/oracle_health_fhir_endpoints/millennium_patient_r4_endpoints.json" },
  nextgen:  { prefix: "NEXTGEN", label: "NextGen", scopes: STD_SCOPES,
              prodBase: "https://fhir.nextgen.com/nge/prod/fhir-api-r4/fhir/r4", directory: "https://services.fhir.nextgen.com/FhirServiceBaseBundle-R4" },
  veradigm: { prefix: "VERADIGM", label: "Veradigm", scopes: STD_SCOPES,
              directory: "https://open.platform.veradigm.com/fhirendpoints/download/R4?endpointFilter=Patient" },
  ecw:      { prefix: "ECW", label: "eClinicalWorks", scopes: STD_SCOPES },        // needs ECW_DIRECTORY_URL
  meditech: { prefix: "MEDITECH", label: "MEDITECH", scopes: STD_SCOPES },         // needs MEDITECH_DIRECTORY_URL
  medicare: { prefix: "MEDICARE", label: "Medicare", kind: "claims",
              scopes: "openid profile launch/patient patient/Patient.read patient/ExplanationOfBenefit.read patient/Coverage.read",
              prodBase: "https://api.bluebutton.cms.gov/v2/fhir", testBase: "https://sandbox.bluebutton.cms.gov/v2/fhir", single: "Medicare (claims & prescriptions)" },
  va:       { prefix: "VA", label: "VA", scopes: STD_SCOPES,
              prodBase: "https://api.va.gov/services/fhir/v0/r4", testBase: "https://sandbox-api.va.gov/services/fhir/v0/r4", single: "VA health care (Veterans Affairs)" },
};
function cfg(vendor?: string): Cfg {
  if (!vendor || vendor === "epic" || !(vendor in VENDORS)) return epicCfg();
  const v = VENDORS[vendor as Exclude<VendorId, "epic">], P = v.prefix, e = epicCfg();
  const test = ["sandbox", "preview", "test", "development"].includes(env(P + "_ENV").toLowerCase());
  return {
    vendor: vendor as VendorId, label: v.label, env: test ? "sandbox" : "production",
    clientId: env(P + "_CLIENT_ID"), secret: env(P + "_CLIENT_SECRET"), secretMode: env(P + "_SECRET_MODE") === "post" ? "post" : "basic",
    pem: pemOf(P + "_PRIVATE_KEY") || e.pem, kid: env(P + "_KEY_ID") || (pemOf(P + "_PRIVATE_KEY") ? "" : e.kid),
    base: normBase(env(P + "_FHIR_BASE") || (test ? (v.testBase || v.prodBase) : v.prodBase) || ""),
    redirect: REDIRECT(), scopes: v.kind === "claims" ? (env(P + "_SCOPES") || v.scopes) : withClinical(env(P + "_SCOPES") || v.scopes, P), kind: v.kind || "fhir",
    // P_AUTH can force "public" | "key" | "secret"; otherwise: secret if given, else the company default (key = reuse the Epic key)
    auth: (["public", "key", "secret"].includes(env(P + "_AUTH")) ? env(P + "_AUTH")
      : env(P + "_CLIENT_SECRET") ? "secret" : pemOf(P + "_PRIVATE_KEY") ? "key" : (v.noSecret || "key")) as Cfg["auth"],
  };
}
const configured = (c: Cfg) => !!(c.clientId && (c.auth === "public" || (c.auth === "secret" ? c.secret : c.pem)));
// Connections saved before company tags existed
function vendorOf(base: string): VendorId {
  let h = ""; try { h = new URL(base).hostname.toLowerCase(); } catch (_) { /* ignore */ }
  if (/(^|\.)platform\.athenahealth\.com$/.test(h)) return "athena";
  if (/(^|\.)cerner\.com$/.test(h)) return "oracle";
  if (/(^|\.)nextgen\.com$/.test(h)) return "nextgen";
  if (/(^|\.)(allscripts|veradigm)\.com$/.test(h)) return "veradigm";
  if (/(^|\.)(healow|eclinicalworks)\.com$/.test(h)) return "ecw";
  if (/(^|\.)bluebutton\.cms\.gov$/.test(h)) return "medicare";
  if (/(^|\.)va\.gov$/.test(h)) return "va";
  return "epic";
}

// ---------- athena: requests on the shared address must name the practice ----------
function athenaPractice(patient: string): string {
  const m = /^a-(\d+)\./.exec(String(patient || "")); return m ? `Organization/a-1.Practice-${m[1]}` : "";
}
function withPractice(url: string, vendor: string, patient: string): string {
  if (vendor !== "athena") return url;
  const p = athenaPractice(patient); if (!p || /[?&]ah-practice=/.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + "ah-practice=" + encodeURIComponent(p);
}

// ---------- endpoint directories (FHIR Bundles of Endpoint + Organization, JSON or NDJSON) ----------
function placeOf(org: any): string {
  const a = Array.isArray(org?.address) ? org.address[0] : null;
  return a ? [a.city, a.state].filter(Boolean).join(", ").slice(0, 60) : "";
}
function parseDirectory(text: string, vendor: VendorId, fallbackBase = ""): Provider[] {
  const bundles: any[] = [];
  try { bundles.push(JSON.parse(text)); }
  catch (_) { for (const line of text.split(/\r?\n/)) { const t = line.trim(); if (t) { try { bundles.push(JSON.parse(t)); } catch (_) { /* skip */ } } } }
  const resources: any[] = [];
  for (const b of bundles) {
    if (b?.resourceType === "Bundle") for (const e of (b.entry || [])) { if (e?.resource) resources.push(e.resource); }
    else if (b?.resourceType) resources.push(b);
  }
  const endpoints = new Map<string, any>();
  for (const r of resources) if (r.resourceType === "Endpoint" && r.id && (!r.status || r.status === "active")) endpoints.set(String(r.id), r);
  const out = new Map<string, Provider>();
  const add = (name: unknown, address: unknown, place = "") => {
    const base = normBase(address || fallbackBase), nm = String(name || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!nm || !/^https:\/\/[^\s]+$/i.test(base)) return;
    const key = (base + "|" + nm).toLowerCase();
    if (!out.has(key)) out.set(key, { name: nm, base, vendor, place: place || undefined });
  };
  let orgs = 0;
  for (const r of resources) {
    if (r.resourceType !== "Organization" || r.active === false) continue;
    for (const ref of (r.endpoint || [])) {
      const id = String(ref?.reference || "").replace(/^Endpoint\//, "");
      const ep = endpoints.get(id); if (ep) { add(r.name, ep.address, placeOf(r)); orgs++; }
    }
  }
  if (!orgs) for (const ep of endpoints.values()) {   // Epic/Veradigm style: name on the Endpoint or a contained Organization
    const c = (ep.contained || []).find((x: any) => x?.resourceType === "Organization");
    add(ep.name || c?.name, ep.address, placeOf(c));
  }
  return [...out.values()];
}
const dirCache = new Map<string, { at: number; list: Provider[] }>();
async function directoryFor(vendor: VendorId): Promise<Provider[]> {
  const c = cfg(vendor);
  if (vendor === "epic") {
    if (c.env === "sandbox") return [{ name: "Epic sandbox (test patients)", base: c.base, vendor }];
  } else if (!configured(c)) return [];
  const hit = dirCache.get(vendor); if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.list;
  let list: Provider[] = [];
  const v = vendor === "epic" ? null : VENDORS[vendor];
  if (v?.single) list = [{ name: v.single, base: c.base, vendor }];
  else {
    const url = vendor === "epic" ? "https://open.epic.com/Endpoints/R4" : (env(v!.prefix + "_DIRECTORY_URL") || v!.directory || "");
    if (url) {
      try {
        const r = await fetch(url, { headers: { Accept: "application/fhir+json, application/json, application/fhir+ndjson" } });
        if (r.ok) list = parseDirectory(await r.text(), vendor, c.base);
        else console.error("directory", vendor, r.status);
      } catch (e) { console.error("directory", vendor, (e as Error).message); }
    }
    if (vendor === "epic") list = list.filter((p) => /\/api\/FHIR\/R4$/i.test(p.base));
    if (vendor === "epic" && c.base && !list.some((p) => p.base.toLowerCase() === c.base.toLowerCase())) list.push({ name: "Novant Health", base: c.base, vendor });
    if (!list.length && c.base && vendor !== "epic") list = [{ name: VENDORS[vendor].label, base: c.base, vendor }];
  }
  if (list.length) dirCache.set(vendor, { at: Date.now(), list });
  return list;
}
const ALL: VendorId[] = ["epic", "athena", "oracle", "nextgen", "veradigm", "ecw", "meditech", "medicare", "va"];
async function allProviders(): Promise<Provider[]> {
  const lists = await Promise.all(ALL.map((v) => directoryFor(v).catch(() => [] as Provider[])));
  return lists.flat();
}
function searchProviders(list: Provider[], q: string, limit = 30): Provider[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return [];
  const label = (p: Provider) => (p.name + " " + (p.place || "") + " " + (p.vendor === "epic" ? "epic mychart" : (VENDORS as any)[p.vendor]?.label || "")).toLowerCase();
  const hits = list.filter((p) => { const t = label(p); return words.every((w) => t.includes(w)); });
  const first = words[0];
  hits.sort((a, b) => {
    const as = a.name.toLowerCase().startsWith(first) ? 0 : 1, bs = b.name.toLowerCase().startsWith(first) ? 0 : 1;
    return as - bs || a.name.length - b.name.length || a.name.localeCompare(b.name);
  });
  return hits.slice(0, limit);
}
async function findProvider(vendor: string, base: string, name?: string): Promise<Provider | null> {
  const v = (ALL as string[]).includes(vendor) ? vendor as VendorId : vendorOf(base);
  const b = normBase(base).toLowerCase();
  const list = (await directoryFor(v)).filter((p) => p.base.toLowerCase() === b);
  if (!list.length) return null;
  return (name && list.find((p) => p.name === name)) || list[0];
}

// ---------- OAuth ----------
async function discover(base: string): Promise<{ auth: string; token: string }> {
  try {
    const r = await fetch(base + "/.well-known/smart-configuration", { headers: { Accept: "application/json" } });
    if (r.ok) { const j = await r.json(); if (j.authorization_endpoint && j.token_endpoint) return { auth: j.authorization_endpoint, token: j.token_endpoint }; }
  } catch (_) { /* fall through */ }
  const root = base.replace(/\/api\/FHIR\/R4$/i, "");
  return { auth: root + "/oauth2/authorize", token: root + "/oauth2/token" };
}
async function clientAssertion(c: Cfg, tokenUrl: string): Promise<string> {
  const der = Uint8Array.from(atob(c.pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "")), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const header: Record<string, string> = { alg: "RS384", typ: "JWT" }; if (c.kid) header.kid = c.kid;
  const claims = { iss: c.clientId, sub: c.clientId, aud: tokenUrl, jti: crypto.randomUUID(), exp: now + 240, nbf: now - 5, iat: now };
  const body = b64u(enc.encode(JSON.stringify(header))) + "." + b64u(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(body));
  return body + "." + b64u(sig);
}
async function tokenRequest(c: Cfg, tokenUrl: string, params: Record<string, string>) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (c.auth === "public") {   // public client: client_id + PKCE code_verifier, no secret
    return await fetch(tokenUrl, { method: "POST", headers, body: new URLSearchParams({ ...params, client_id: c.clientId }) });
  }
  if (c.auth === "secret" && c.secret) {   // client secret: HTTP Basic (default) or in the form body
    if (c.secretMode === "post") return await fetch(tokenUrl, { method: "POST", headers, body: new URLSearchParams({ ...params, client_id: c.clientId, client_secret: c.secret }) });
    headers.Authorization = "Basic " + btoa(encodeURIComponent(c.clientId) + ":" + encodeURIComponent(c.secret));
    return await fetch(tokenUrl, { method: "POST", headers, body: new URLSearchParams(params) });
  }
  const body = new URLSearchParams({
    ...params, client_id: c.clientId,
    client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
    client_assertion: await clientAssertion(c, tokenUrl),
  });
  return await fetch(tokenUrl, { method: "POST", headers, body });
}


const cors = { "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Vary": "Origin" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const ymd = (s: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(s || "")) ? String(s).slice(0, 10) : "");

function htmlToText(h: string): string {
  return h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

type Row = { access_token: string; refresh_token: string; expires_at: string; patient_id: string; fhir_base: string; org_name: string; vendor: string | null };
const rowVendor = (row: Row) => (row.vendor && row.vendor !== "epic") ? row.vendor : vendorOf(row.fhir_base);

async function accessToken(db: any, uid: string, row: Row, force = false) {
  if (!force && Date.parse(row.expires_at) - Date.now() > 60000) return { token: row.access_token, patient: row.patient_id, base: row.fhir_base };
  if (!row.refresh_token || row.refresh_token === "none") throw new Error("reconnect");
  const vc = cfg(rowVendor(row));
  const ep = await discover(row.fhir_base);
  const r = await tokenRequest(vc, ep.token, { grant_type: "refresh_token", refresh_token: row.refresh_token });
  if (!r.ok) throw new Error("reconnect");
  const t = await r.json();
  // rolling refresh tokens: always keep the newest refresh token
  await db.rpc("mychart_save_tokens", {
    p_user: uid, p_base: row.fhir_base, p_access: t.access_token, p_refresh: t.refresh_token || row.refresh_token,
    p_expires: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(), p_scope: t.scope || null, p_patient: t.patient || null, p_env: null, p_org: null,
  });
  return { token: t.access_token, patient: t.patient || row.patient_id, base: row.fhir_base };
}

async function fhir(url: string, token: string, accept = "application/fhir+json") {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: accept } });
  if (r.status === 401) throw new Error("unauthorized");
  if (r.status === 429) throw new Error("busy");
  if (!r.ok) throw new Error("upstream " + r.status);
  return r;
}

async function pullMeds(base: string, patient: string, token: string, vendor: string) {
  const j = await (await fhir(withPractice(`${base}/MedicationRequest?patient=${encodeURIComponent(patient)}&status=active`, vendor, patient), token)).json();
  const seen = new Set<string>(), out: { name: string; dose: string; date: string }[] = [];
  for (const e of (j.entry || []).slice(0, 100)) {
    const m = e.resource; if (!m || m.resourceType !== "MedicationRequest" || (m.status && m.status !== "active")) continue;
    const name = String(m.medicationCodeableConcept?.text || m.medicationCodeableConcept?.coding?.[0]?.display || m.medicationReference?.display || "").trim().slice(0, 60);
    if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    out.push({ name, dose: String(m.dosageInstruction?.[0]?.text || "").trim().slice(0, 60), date: ymd(m.authoredOn) });
  }
  return out;
}

async function pullNotes(base: string, patient: string, token: string, vendor: string) {
  const j = await (await fhir(withPractice(`${base}/DocumentReference?patient=${encodeURIComponent(patient)}&category=clinical-note&_count=20`, vendor, patient), token)).json();
  const docs = (j.entry || []).map((e: any) => e.resource).filter((d: any) => d && d.resourceType === "DocumentReference")
    .sort((a: any, b: any) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, 8);
  const origin = new URL(base).origin, out: any[] = [];
  for (const d of docs) {
    let text = "";
    for (const ct of d.content || []) {
      const a = ct.attachment || {}; const type = String(a.contentType || "");
      if (!/^(text\/html|text\/plain|application\/xhtml\+xml)/i.test(type)) continue;
      try {
        if (a.data) { text = atob(a.data); }
        else if (a.url) {
          const abs = new URL(a.url, base + "/"); if (abs.origin !== origin) continue;   // only ever fetch from the record holder's own server
          text = await (await fhir(withPractice(abs.toString(), vendor, patient), token, type.split(";")[0])).text();
        }
      } catch (_) { continue; }
      if (text) { if (/html/i.test(type)) text = htmlToText(text); break; }
    }
    out.push({ id: String(d.id || "").slice(0, 80), date: ymd(d.date), title: String(d.type?.text || d.type?.coding?.[0]?.display || "Visit note").slice(0, 100), author: String(d.author?.[0]?.display || "").slice(0, 80), text: text.slice(0, 3000) });
  }
  return out;
}

// Medicare (Blue Button): prescriptions filled in the last ~4 months from Part D claims. No visit notes exist in claims data.
async function pullMedicareMeds(base: string, patient: string, token: string) {
  const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
  const j = await (await fhir(`${base}/ExplanationOfBenefit?patient=${encodeURIComponent(patient)}&type=pde&service-date=ge${since}&_count=50`, token)).json();
  const seen = new Set<string>(), out: { name: string; dose: string; date: string }[] = [];
  const eobs = (j.entry || []).map((e: any) => e.resource).filter((r: any) => r && r.resourceType === "ExplanationOfBenefit")
    .sort((a: any, b: any) => String(b.item?.[0]?.servicedDate || b.billablePeriod?.start || "").localeCompare(String(a.item?.[0]?.servicedDate || a.billablePeriod?.start || "")));
  for (const r of eobs) {
    const it = r.item?.[0] || {};
    const cc = it.productOrService || {};
    const name = String(cc.text || (cc.coding || []).find((x: any) => x?.display)?.display || "").trim().slice(0, 60);
    if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    const qty = it.quantity?.value ? `${it.quantity.value} filled` : "";
    out.push({ name, dose: qty, date: ymd(it.servicedDate || r.billablePeriod?.start) });
  }
  return out;
}

// ---------- labs, diagnoses, allergies ----------
// Optional: a hospital that did not grant these scopes (or does not support them) just returns nothing,
// and the rest of the sync still succeeds.
async function optional<T>(f: () => Promise<T>, empty: T): Promise<T> {
  try { return await f(); }
  catch (e) { const m = (e as Error).message; if (m === "unauthorized" || m === "busy") throw e; return empty; }
}
const ccText = (cc: any) => String(cc?.text || (cc?.coding || []).find((x: any) => x?.display)?.display || "").replace(/\s+/g, " ").trim();
async function searchAll(url: string, token: string, max = 200) {
  const out: any[] = []; let next: string | null = url, pages = 0; const origin = new URL(url).origin;
  while (next && pages < 3 && out.length < max) {
    const j: any = await (await fhir(next, token)).json(); pages++;
    for (const e of (j.entry || [])) if (e?.resource) out.push(e.resource);
    const n = (j.link || []).find((l: any) => l?.relation === "next")?.url || null;
    next = n && new URL(n, url).origin === origin ? n : null;   // never follow paging links off the record holder's server
  }
  return out.slice(0, max);
}
function labRow(o: any) {
  if (!o || o.resourceType !== "Observation" || ["entered-in-error", "cancelled"].includes(o.status)) return null;
  const name = ccText(o.code).slice(0, 80); if (!name) return null;
  const date = ymd(o.effectiveDateTime || o.effectivePeriod?.start || o.issued); if (!date) return null;
  const q = o.valueQuantity; let value = "", num: number | null = null, unit = "";
  if (q && typeof q.value === "number") { num = q.value; value = String(q.value); unit = String(q.unit || q.code || "").slice(0, 20); }
  else if (o.valueString) value = String(o.valueString).slice(0, 60);
  else if (o.valueCodeableConcept) value = ccText(o.valueCodeableConcept).slice(0, 60);
  if (!value) return null;
  const rr = (o.referenceRange || [])[0] || {};
  const low = typeof rr.low?.value === "number" ? rr.low.value : null, high = typeof rr.high?.value === "number" ? rr.high.value : null;
  const flagCode = String(o.interpretation?.[0]?.coding?.[0]?.code || "").toUpperCase();
  const flag = /^(H|HH|HU|>|A|AA)$/.test(flagCode) ? (flagCode.startsWith("A") ? "abnormal" : "high") : /^(L|LL|LU|<)$/.test(flagCode) ? "low"
    : (num !== null && high !== null && num > high) ? "high" : (num !== null && low !== null && num < low) ? "low" : "";
  return { name, date, value, num, unit, low, high, range: String(rr.text || (low !== null || high !== null ? `${low ?? ""}–${high ?? ""}` : "")).slice(0, 40), flag };
}
async function pullLabs(base: string, patient: string, token: string, vendor: string) {
  const since = new Date(Date.now() - 2 * 365 * 86400000).toISOString().slice(0, 10);
  const list = await searchAll(withPractice(`${base}/Observation?patient=${encodeURIComponent(patient)}&category=laboratory&date=ge${since}&_count=100`, vendor, patient), token, 250);
  const rows = list.map(labRow).filter(Boolean) as any[];
  const seen = new Set<string>();
  return rows.filter((r) => { const k = (r.name + "|" + r.date + "|" + r.value).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
}
async function pullConditions(base: string, patient: string, token: string, vendor: string) {
  const list = await searchAll(withPractice(`${base}/Condition?patient=${encodeURIComponent(patient)}&category=problem-list-item&_count=100`, vendor, patient), token, 100);
  const seen = new Set<string>(), out: any[] = [];
  for (const c of list) {
    if (c?.resourceType !== "Condition" || c.verificationStatus?.coding?.[0]?.code === "entered-in-error" || c.verificationStatus?.coding?.[0]?.code === "refuted") continue;
    const name = ccText(c.code).slice(0, 80); if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    const status = String(c.clinicalStatus?.coding?.[0]?.code || "").toLowerCase();
    out.push({ name, status: ["resolved", "inactive", "remission"].includes(status) ? status : "active", since: ymd(c.onsetDateTime || c.recordedDate) });
  }
  return out.slice(0, 60);
}
async function pullAllergies(base: string, patient: string, token: string, vendor: string) {
  const list = await searchAll(withPractice(`${base}/AllergyIntolerance?patient=${encodeURIComponent(patient)}&_count=100`, vendor, patient), token, 60);
  const seen = new Set<string>(), out: any[] = [];
  for (const a of list) {
    if (a?.resourceType !== "AllergyIntolerance" || a.verificationStatus?.coding?.[0]?.code === "entered-in-error") continue;
    const status = String(a.clinicalStatus?.coding?.[0]?.code || "active").toLowerCase(); if (status !== "active") continue;
    const name = ccText(a.code).slice(0, 80); if (!name || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase());
    const reaction = ccText(a.reaction?.[0]?.manifestation?.[0]).slice(0, 60);
    out.push({ name, reaction, severity: String(a.criticality === "high" ? "high" : a.reaction?.[0]?.severity || "").slice(0, 12) });
  }
  return out.slice(0, 40);
}
async function pullClinical(base: string, patient: string, token: string, vendor: string) {
  const [labs, conditions, allergies] = await Promise.all([
    optional(() => pullLabs(base, patient, token, vendor), [] as any[]),
    optional(() => pullConditions(base, patient, token, vendor), [] as any[]),
    optional(() => pullAllergies(base, patient, token, vendor), [] as any[]),
  ]);
  return { labs, conditions, allergies };
}

async function syncOne(db: any, uid: string, row: Row) {
  const vendor = rowVendor(row), vc = cfg(vendor);
  let a = await accessToken(db, uid, row);
  if (!a.patient) throw new Error("reconnect");
  const get = async (x: { token: string; patient: string; base: string }) => vc.kind === "claims"
    ? [await pullMedicareMeds(x.base, x.patient, x.token), [] as any[], { labs: [], conditions: [], allergies: [] }]
    : await Promise.all([pullMeds(x.base, x.patient, x.token, vendor), pullNotes(x.base, x.patient, x.token, vendor), pullClinical(x.base, x.patient, x.token, vendor)]);
  let res;
  try { res = await get(a); }
  catch (e) {
    if ((e as Error).message !== "unauthorized") throw e;
    a = await accessToken(db, uid, row, true); res = await get(a);
  }
  await db.from("mychart_tokens").update({ last_sync: new Date().toISOString() }).eq("user_id", uid).eq("fhir_base", row.fhir_base);
  // Note ids from the original (Novant) connection stay as they were so already-imported notes are not duplicated
  const prefix = row.fhir_base === epicCfg().base ? "" : row.fhir_base + "|";
  const notes = (res[1] as any[]).map((n: any) => ({ ...n, id: prefix + n.id, source: row.org_name || "Health record" }));
  const src = row.org_name || "Health record";
  const cl = res[2] as any;
  return { meds: res[0] as any[], notes,
    labs: (cl.labs || []).map((l: any) => ({ ...l, source: src })),
    conditions: (cl.conditions || []).map((c: any) => ({ ...c, source: src })),
    allergies: (cl.allergies || []).map((a: any) => ({ ...a, source: src })) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json();
    const action = body?.action;
    const c = epicCfg();
    const ready = configured(c) && !!c.base;
    const pub = (p: Provider) => ({ name: p.name, base: p.base, vendor: p.vendor, place: p.place || "", label: p.vendor === "epic" ? "Epic MyChart" : VENDORS[p.vendor].label });

    if (action === "search") {
      const q = String(body?.q || "").slice(0, 80);
      return json({ results: searchProviders(await allProviders(), q).map(pub), ready });
    }
    if (action === "providers") {   // older app versions: full list (Epic + small single-entry companies)
      const list = (await Promise.all(ALL.map((v) => directoryFor(v)))).flat().filter((p) => p.vendor === "epic" || VENDORS[p.vendor as Exclude<VendorId, "epic">]?.single);
      return json({ providers: list.map(pub), env: c.env, ready });
    }
    if (action === "status") {
      const { data } = await db.from("mychart_tokens").select("fhir_base,org_name,last_sync,vendor").eq("user_id", user.id);
      const conns = (data || []).map((r: any) => ({ base: r.fhir_base, name: r.org_name || "Health record", lastSync: r.last_sync, vendor: r.vendor || "epic" }));
      const last = conns.map((x: any) => x.lastSync).filter(Boolean).sort().pop() ?? null;
      return json({ connected: conns.length > 0, connections: conns, lastSync: last, env: c.env, ready });
    }
    if (action === "start") {
      const base = body?.base ? String(body.base) : c.base;
      const p = await findProvider(String(body?.vendor || ""), base, body?.name ? String(body.name) : undefined);
      if (!p) return json({ error: "unknown_provider" }, 400);
      const vc = cfg(p.vendor);
      if (!configured(vc)) return json({ error: "not_configured" });
      const ep = await discover(p.base);
      const state = crypto.randomUUID().replace(/-/g, "");
      const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
      const challenge = b64u(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
      await db.from("mychart_oauth_state").delete().eq("user_id", user.id);
      await db.from("mychart_oauth_state").insert({ state, user_id: user.id, verifier, fhir_base: p.base, org_name: p.name, vendor: p.vendor });
      const q = new URLSearchParams({ response_type: "code", client_id: vc.clientId, redirect_uri: vc.redirect, scope: vc.scopes, state, aud: p.base, code_challenge: challenge, code_challenge_method: "S256" });
      return json({ url: `${ep.auth}?${q}` });
    }
    if (action === "disconnect") {
      let q = db.from("mychart_tokens").delete().eq("user_id", user.id);
      if (body?.base) q = q.eq("fhir_base", normBase(body.base));
      await q;
      return json({ ok: true });
    }
    if (action === "sync") {
      const { data } = await db.rpc("mychart_get_tokens", { p_user: user.id, p_base: body?.base ? normBase(body.base) : null });
      const rows: Row[] = Array.isArray(data) ? data : [];
      if (!rows.length) return json({ error: "reconnect" });
      const results: any[] = [], meds: any[] = [], notes: any[] = [], labs: any[] = [], conditions: any[] = [], allergies: any[] = [];
      for (const row of rows) {
        try {
          const r = await syncOne(db, user.id, row);
          results.push({ base: row.fhir_base, name: row.org_name, ok: true, notes: r.notes.length, labs: r.labs.length });
          meds.push(...r.meds); notes.push(...r.notes); labs.push(...r.labs); conditions.push(...r.conditions); allergies.push(...r.allergies);
        } catch (e) {
          const m = (e as Error).message;
          if (m === "reconnect") await db.from("mychart_tokens").delete().eq("user_id", user.id).eq("fhir_base", row.fhir_base);
          else console.error("record sync", row.org_name, m);
          results.push({ base: row.fhir_base, name: row.org_name, ok: false, error: m === "reconnect" || m === "busy" ? m : "failed" });
        }
      }
      const okAny = results.some((r) => r.ok);
      if (!okAny) {
        const errs = results.map((r) => r.error);
        return json({ error: errs.every((e) => e === "reconnect") ? "reconnect" : errs.includes("busy") ? "busy" : "failed", results });
      }
      const seen = new Set<string>(); const medsU = meds.filter((m) => { const k = m.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      const uniq = (xs: any[], key: (x: any) => string) => { const s = new Set<string>(); return xs.filter((x) => { const k = key(x); if (s.has(k)) return false; s.add(k); return true; }); };
      return json({ meds: medsU, notes, results,
        labs: uniq(labs, (l) => (l.name + "|" + l.date + "|" + l.value).toLowerCase()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300),
        conditions: uniq(conditions, (c) => c.name.toLowerCase()), allergies: uniq(allergies, (a) => a.name.toLowerCase()) });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    const m = (e as Error).message;
    if (m === "reconnect" || m === "busy") return json({ error: m });
    console.error("mychart-connect", m);
    return json({ error: "Something went wrong" }, 500);
  }
});
