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


Deno.serve(async (req) => {
  const u = new URL(req.url);
  const app = Deno.env.get("APP_URL")!;
  const back = (q: string) => Response.redirect(app + (app.includes("?") ? "&" : "?") + "mychart=" + q, 302);
  const code = u.searchParams.get("code"), state = u.searchParams.get("state");
  if (u.searchParams.get("error") || !code || !state) return back("denied");

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: st } = await db.from("mychart_oauth_state").select("user_id,verifier,created_at,fhir_base,org_name,vendor").eq("state", state).maybeSingle();
  if (!st || Date.now() - Date.parse(st.created_at) > 10 * 60 * 1000) return back("expired");
  await db.from("mychart_oauth_state").delete().eq("state", state);

  const base = normBase(st.fhir_base || epicCfg().base);
  if (!base) return back("failed");
  const vendor = st.vendor || vendorOf(base);
  const c = cfg(vendor);
  if (!configured(c)) return back("failed");
  try {
    const ep = await discover(base);
    const r = await tokenRequest(c, ep.token, { grant_type: "authorization_code", code, redirect_uri: c.redirect, code_verifier: st.verifier });
    if (!r.ok) { console.error("token exchange failed", vendor, st.org_name, r.status, (await r.text()).slice(0, 200)); return back("failed"); }
    const t = await r.json();
    if (!t.access_token) return back("failed");
    const { error } = await db.rpc("mychart_save_tokens", {
      p_user: st.user_id, p_base: base, p_access: t.access_token, p_refresh: t.refresh_token || "none",
      p_expires: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(),
      p_scope: t.scope || "", p_patient: t.patient || null, p_env: c.env, p_org: st.org_name || c.label, p_vendor: vendor,
    });
    if (error) { console.error("save tokens", error.message); return back("failed"); }
    return back("connected");
  } catch (e) { console.error("callback", (e as Error).message); return back("failed"); }
});
