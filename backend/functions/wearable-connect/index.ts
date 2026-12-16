import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// --- shared by wearable-connect and wearable-callback ---
// Direct cloud connections to wearables that don't go through Apple Health:
//   google = Google Health API (Fitbit devices and Pixel Watch; replaced the Fitbit Web API in 2026)
//   oura   = Oura API v2
// A provider only shows up in the app once its client ID and secret are set as Supabase secrets.
const env = (k: string) => (Deno.env.get(k) || "").trim();
const REDIRECT = () => env("WEARABLE_REDIRECT_URI") || "https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/wearable-callback";
type ProviderId = "google" | "oura" | "withings";
type Prov = { id: ProviderId; label: string; clientId: string; secret: string; auth: string; token: string; scopes: string; pkce: boolean };
const PROVIDERS: Record<ProviderId, () => Prov> = {
  google: () => ({
    id: "google", label: "Fitbit / Pixel Watch (Google Health)", clientId: env("GOOGLE_HEALTH_CLIENT_ID"), secret: env("GOOGLE_HEALTH_CLIENT_SECRET"),
    auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", pkce: true,
    scopes: env("GOOGLE_HEALTH_SCOPES") || [
      "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
      "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
      "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
    ].join(" "),
  }),
  oura: () => ({
    id: "oura", label: "Oura Ring", clientId: env("OURA_CLIENT_ID"), secret: env("OURA_CLIENT_SECRET"),
    auth: "https://cloud.ouraring.com/oauth/authorize", token: "https://api.ouraring.com/oauth/token", pkce: false,
    scopes: env("OURA_SCOPES") || "daily heartrate",
  }),
  withings: () => ({
    id: "withings", label: "Withings", clientId: env("WITHINGS_CLIENT_ID"), secret: env("WITHINGS_CLIENT_SECRET"),
    auth: "https://account.withings.com/oauth2_user/authorize2", token: "https://wbsapi.withings.net/v2/oauth2", pkce: false,
    scopes: env("WITHINGS_SCOPES") || "user.activity",
  }),
};
const prov = (id: unknown): Prov | null => (id === "google" || id === "oura" || id === "withings") ? PROVIDERS[id]() : null;
const ready = (p: Prov) => !!(p.clientId && p.secret);
const b64u = (a: Uint8Array) => { let s = ""; for (const x of a) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

async function tokenCall(p: Prov, params: Record<string, string>) {
  const body = new URLSearchParams({ ...params, client_id: p.clientId, client_secret: p.secret, ...(p.id === "withings" ? { action: "requesttoken" } : {}) });
  const r = await fetch(p.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", Accept: "application/json" }, body });
  if (!r.ok) throw new Error(p.id + " token " + r.status + " " + (await r.text()).slice(0, 160));
  const j = await r.json();
  if (p.id === "withings") { if (j?.status !== 0 || !j?.body) throw new Error("withings token status " + j?.status); return j.body; }   // Withings wraps replies in { status, body }
  return j;
}

const cors = { "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Vary": "Origin" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const ymdUTC = (d: Date) => d.toISOString().slice(0, 10);
const clampNum = (v: unknown, lo: number, hi: number) => { const n = Number(v); return isFinite(n) && n >= lo && n <= hi ? n : null; };

// ---- reading numbers out of responses whose exact shape may vary ----
function findNum(o: any, re: RegExp, depth = 0): number | null {
  if (!o || typeof o !== "object" || depth > 5) return null;
  for (const [k, v] of Object.entries(o)) { if (re.test(k) && typeof v === "number" && isFinite(v)) return v; if (re.test(k) && typeof v === "string" && v.trim() !== "" && isFinite(Number(v))) return Number(v); }
  for (const v of Object.values(o)) { if (v && typeof v === "object") { const n = findNum(v, re, depth + 1); if (n !== null) return n; } }
  return null;
}
function findDate(o: any, depth = 0): string | null {
  if (!o || typeof o !== "object" || depth > 5) return null;
  const d = (o as any).date;
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  if (d && typeof d === "object" && d.year && d.month && d.day) return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  for (const v of Object.values(o)) { if (v && typeof v === "object") { const r = findDate(v, depth + 1); if (r) return r; } }
  return null;
}
// A UTC time plus the offset the device recorded, turned into that person's local calendar day.
function localDayOf(o: any, keys: string[]): string | null {
  for (const k of keys) {
    const t = findStr(o, new RegExp("^" + k + "$"));
    if (t && isFinite(Date.parse(t))) {
      const off = findStr(o, new RegExp("^" + k.replace(/Time$/, "") + "UtcOffset$")) || findStr(o, /utcOffset$/i);
      const secs = off && /^-?\d+(\.\d+)?s$/.test(off) ? parseFloat(off) : 0;
      return new Date(Date.parse(t) + secs * 1000).toISOString().slice(0, 10);
    }
  }
  return null;
}
function findStr(o: any, re: RegExp, depth = 0): string | null {
  if (!o || typeof o !== "object" || depth > 5) return null;
  for (const [k, v] of Object.entries(o)) if (re.test(k) && typeof v === "string") return v;
  for (const v of Object.values(o)) { if (v && typeof v === "object") { const r = findStr(v, re, depth + 1); if (r) return r; } }
  return null;
}

type Day = { date: string; steps?: number; rhr?: number; hrv?: number; sleep_hours?: number };
const dayMap = () => { const m = new Map<string, Day>(); return { m, get: (d: string) => { if (!m.has(d)) m.set(d, { date: d }); return m.get(d)!; } }; };

async function getJson(url: string, token: string) {
  const r = await fetch(url, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
  if (r.status === 401) throw new Error("unauthorized");
  if (r.status === 429) throw new Error("busy");
  if (!r.ok) throw new Error("upstream " + r.status);
  return await r.json();
}

// ---- Google Health API (Fitbit / Pixel Watch) ----
async function googleList(token: string, type: string, filter: string, max = 3) {
  const out: any[] = []; let page = ""; let n = 0;
  do {
    const q = new URLSearchParams({ pageSize: "1000", filter }); if (page) q.set("pageToken", page);
    const j = await getJson(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints?${q}`, token);
    out.push(...(j.dataPoints || [])); page = j.nextPageToken || ""; n++;
  } while (page && n < max);
  return out;
}
async function pullGoogle(token: string, days: number): Promise<Day[]> {
  const since = new Date(Date.now() - days * 864e5), sinceIso = since.toISOString(), sinceDay = ymdUTC(since);
  const D = dayMap();
  const safe = async (f: () => Promise<void>) => { try { await f(); } catch (e) { const m = (e as Error).message; if (m === "unauthorized" || m === "busy") throw e; console.error("google part", m); } };
  await safe(async () => {
    for (const p of await googleList(token, "steps", `steps.interval.start_time >= "${sinceIso}"`)) {
      const d = localDayOf(p, ["startTime"]) || findDate(p); const n = findNum(p, /^count(Sum)?$/i);
      if (d && n !== null) { const x = D.get(d); x.steps = (x.steps || 0) + n; }
    }
  });
  await safe(async () => {
    for (const p of await googleList(token, "daily-resting-heart-rate", `daily_resting_heart_rate.date >= "${sinceDay}"`)) {
      const d = findDate(p); const n = findNum(p, /beatsPerMinute|bpm/i); if (d && n !== null) D.get(d).rhr = n;
    }
  });
  await safe(async () => {
    for (const p of await googleList(token, "daily-heart-rate-variability", `daily_heart_rate_variability.date >= "${sinceDay}"`)) {
      const d = findDate(p); const n = findNum(p, /milli|rmssd|hrv|average/i); if (d && n !== null) D.get(d).hrv = n;
    }
  });
  await safe(async () => {
    for (const p of await googleList(token, "sleep", `sleep.interval.end_time >= "${sinceIso}"`)) {
      const d = localDayOf(p, ["endTime"]); const mins = findNum(p, /minutesAsleep|asleepMinutes|minutes_asleep/i);
      if (d && mins !== null) { const x = D.get(d); x.sleep_hours = Math.round(((x.sleep_hours || 0) + mins / 60) * 10) / 10; }
    }
  });
  return [...D.m.values()];
}

// ---- Oura API v2 ----
async function pullOura(token: string, days: number): Promise<Day[]> {
  const start = ymdUTC(new Date(Date.now() - days * 864e5)), end = ymdUTC(new Date(Date.now() + 864e5));
  const D = dayMap();
  const act = await getJson(`https://api.ouraring.com/v2/usercollection/daily_activity?start_date=${start}&end_date=${end}`, token);
  for (const a of (act.data || [])) if (a.day && typeof a.steps === "number") D.get(a.day).steps = a.steps;
  const sl = await getJson(`https://api.ouraring.com/v2/usercollection/sleep?start_date=${start}&end_date=${end}`, token);
  for (const s of (sl.data || [])) {
    if (!s.day) continue; const x = D.get(s.day);
    if (typeof s.total_sleep_duration === "number") x.sleep_hours = Math.round(((x.sleep_hours || 0) + s.total_sleep_duration / 3600) * 10) / 10;
    if (s.type === "long_sleep" || s.type === undefined) {
      if (typeof s.lowest_heart_rate === "number") x.rhr = s.lowest_heart_rate;
      if (typeof s.average_hrv === "number") x.hrv = s.average_hrv;
    }
  }
  return [...D.m.values()];
}

// ---- Withings (scales, watches, sleep analyzers): POST form requests, replies wrapped in { status, body } ----
async function withingsCall(path: string, params: Record<string, string>, token: string) {
  const r = await fetch("https://wbsapi.withings.net" + path, { method: "POST", headers: { Authorization: "Bearer " + token, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  if (!r.ok) throw new Error("upstream " + r.status);
  const j = await r.json();
  if (j?.status === 401) throw new Error("unauthorized");
  if (j?.status === 601) throw new Error("busy");
  if (j?.status !== 0) throw new Error("withings status " + j?.status);
  return j.body || {};
}
async function pullWithings(token: string, days: number): Promise<Day[]> {
  const start = ymdUTC(new Date(Date.now() - days * 864e5)), end = ymdUTC(new Date(Date.now() + 864e5));
  const D = dayMap();
  const act = await withingsCall("/v2/measure", { action: "getactivity", startdateymd: start, enddateymd: end, data_fields: "steps" }, token);
  for (const a of (act.activities || [])) if (a?.date && typeof a.steps === "number") D.get(String(a.date).slice(0, 10)).steps = a.steps;
  try {
    const sl = await withingsCall("/v2/sleep", { action: "getsummary", startdateymd: start, enddateymd: end, data_fields: "total_sleep_time,hr_min" }, token);
    for (const s of (sl.series || [])) {
      const d = String(s?.date || "").slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue; const x = D.get(d), dt = s?.data || {};
      if (typeof dt.total_sleep_time === "number") x.sleep_hours = Math.round(((x.sleep_hours || 0) + dt.total_sleep_time / 3600) * 10) / 10;
      if (typeof dt.hr_min === "number") x.rhr = dt.hr_min;
    }
  } catch (e) { const m = (e as Error).message; if (m === "unauthorized") throw e; console.error("withings sleep", m); }
  return [...D.m.values()];
}

function cleanDays(list: Day[]): Day[] {
  const today = ymdUTC(new Date(Date.now() + 864e5));
  return list.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date <= today).map((d) => {
    const o: Day = { date: d.date };
    const s = clampNum(d.steps, 0, 200000); if (s !== null) o.steps = Math.round(s);
    const r = clampNum(d.rhr, 25, 220); if (r !== null) o.rhr = Math.round(r);
    const h = clampNum(d.hrv, 1, 400); if (h !== null) o.hrv = Math.round(h);
    const z = clampNum(d.sleep_hours, 0.5, 20); if (z !== null) o.sleep_hours = z;
    return o;
  }).filter((d) => Object.keys(d).length > 1).sort((a, b) => a.date.localeCompare(b.date));
}

type Row = { provider: ProviderId; access_token: string; refresh_token: string; expires_at: string; last_sync: string | null };
async function freshToken(db: any, uid: string, row: Row, force = false): Promise<string> {
  if (!force && Date.parse(row.expires_at) - Date.now() > 60000) return row.access_token;
  if (!row.refresh_token) throw new Error("reconnect");
  const p = prov(row.provider)!;
  let t: any; try { t = await tokenCall(p, { grant_type: "refresh_token", refresh_token: row.refresh_token }); } catch (_) { throw new Error("reconnect"); }
  await db.rpc("wearable_save_tokens", { p_user: uid, p_provider: row.provider, p_access: t.access_token, p_refresh: t.refresh_token || row.refresh_token,
    p_expires: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(), p_scope: t.scope || null });
  return t.access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    if (action === "status") {
      const { data } = await db.from("wearable_tokens").select("provider,last_sync").eq("user_id", user.id);
      const available = (["google", "oura", "withings"] as ProviderId[]).map((id) => PROVIDERS[id]()).filter(ready).map((p) => ({ id: p.id, label: p.label }));
      return json({ available, connected: (data || []).map((r: any) => ({ id: r.provider, label: PROVIDERS[r.provider as ProviderId]().label, lastSync: r.last_sync })) });
    }
    if (action === "start") {
      const p = prov(body?.provider); if (!p || !ready(p)) return json({ error: "not_configured" });
      const state = crypto.randomUUID().replace(/-/g, "");
      const verifier = b64u(crypto.getRandomValues(new Uint8Array(48)));
      await db.from("wearable_oauth_state").delete().eq("user_id", user.id);
      await db.from("wearable_oauth_state").insert({ state, user_id: user.id, provider: p.id, verifier });
      const q = new URLSearchParams({ response_type: "code", client_id: p.clientId, redirect_uri: REDIRECT(), scope: p.scopes, state });
      if (p.id === "google") { q.set("access_type", "offline"); q.set("prompt", "consent"); }
      if (p.id === "withings") q.set("scope", p.scopes.replace(/\s+/g, ","));
      if (p.pkce) { q.set("code_challenge", b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))); q.set("code_challenge_method", "S256"); }
      return json({ url: `${p.auth}?${q}` });
    }
    if (action === "disconnect") {
      const p = prov(body?.provider); if (!p) return json({ error: "Unknown provider" }, 400);
      await db.from("wearable_tokens").delete().eq("user_id", user.id).eq("provider", p.id);
      return json({ ok: true });
    }
    if (action === "sync") {
      const { data } = await db.rpc("wearable_get_tokens", { p_user: user.id });
      const rows: Row[] = Array.isArray(data) ? data : [];
      if (!rows.length) return json({ days: [], results: [] });
      const all: Day[] = [], results: any[] = [];
      for (const row of rows) {
        try {
          const span = row.last_sync ? 14 : 60;
          const pull = (t: string) => row.provider === "google" ? pullGoogle(t, span) : row.provider === "withings" ? pullWithings(t, span) : pullOura(t, span);
          let tok = await freshToken(db, user.id, row), list: Day[];
          try { list = await pull(tok); }
          catch (e) { if ((e as Error).message !== "unauthorized") throw e; tok = await freshToken(db, user.id, row, true); list = await pull(tok); }
          const clean = cleanDays(list); all.push(...clean.map((d) => ({ ...d, source: row.provider })) as any);
          await db.from("wearable_tokens").update({ last_sync: new Date().toISOString() }).eq("user_id", user.id).eq("provider", row.provider);
          results.push({ provider: row.provider, ok: true, days: clean.length });
        } catch (e) {
          const m = (e as Error).message;
          if (m === "reconnect") await db.from("wearable_tokens").delete().eq("user_id", user.id).eq("provider", row.provider);
          else console.error("wearable sync", row.provider, m);
          results.push({ provider: row.provider, ok: false, error: m === "reconnect" || m === "busy" ? m : "failed" });
        }
      }
      return json({ days: all, results });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("wearable-connect", (e as Error).message);
    return json({ error: "Something went wrong" }, 500);
  }
});
