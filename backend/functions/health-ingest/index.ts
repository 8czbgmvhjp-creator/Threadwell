import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Receives data from outside the app with a personal token (Bearer mct_...), not a login session:
//  - daily Apple Health numbers from an iPhone Shortcut ({ date, steps, rhr, hrv, workout_minutes, sleep } or { days: [...] })
//  - quick check-ins from an Apple Watch Shortcut or an Android / Wear OS notification button
//    ({ log: { date, pain, energy, mood, symptom, note, meds_slot } } or { logs: [...] })
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, "0")).join("");
const num = (v: unknown, lo: number, hi: number): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  return isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : null;
};
function okDate(s: unknown): string | null {
  const date = String(s || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(date + "T12:00:00Z"), now = Date.now();
  return isFinite(t) && t <= now + 36 * 3600e3 && t >= now - 120 * 86400e3 ? date : null;
}

// Sleep from Apple Health (Apple Watch). Shortcuts may send hours, minutes or seconds, sometimes with a unit
// word ("7.5 hr"), so the size of the number decides the unit: over 1440 is seconds, over 24 is minutes.
function sleepHours(d: any): number | null {
  const pick = (v: unknown) => { const m = /-?\d+(?:\.\d+)?/.exec(String(v ?? "").replace(/,/g, "")); return m ? Number(m[0]) : NaN; };
  let h = NaN;
  if (d.sleep_hours !== undefined && d.sleep_hours !== "") h = pick(d.sleep_hours);
  else if (d.sleep_minutes !== undefined && d.sleep_minutes !== "") h = pick(d.sleep_minutes) / 60;
  else if (d.sleep !== undefined && d.sleep !== "") { const v = pick(d.sleep); h = v > 1440 ? v / 3600 : v > 24 ? v / 60 : v; }
  return isFinite(h) && h >= 0.5 && h <= 20 ? Math.round(h * 100) / 100 : null;
}

function cleanDay(d: any): Record<string, unknown> | null {
  if (!d || typeof d !== "object") return null;
  const date = okDate(d.date); if (!date) return null;
  const out: Record<string, unknown> = { date };
  const steps = num(d.steps, 0, 200000); if (steps !== null) out.steps = Math.round(steps);
  const rhr = num(d.rhr, 25, 220); if (rhr !== null) out.rhr = Math.round(rhr);
  const hrv = num(d.hrv, 1, 400); if (hrv !== null) out.hrv = Math.round(hrv);
  const wm = num(d.workout_minutes, 1, 1440); if (wm !== null) out.workout_minutes = Math.round(wm);
  const sh = sleepHours(d); if (sh !== null) out.sleep_hours = sh;
  if (Array.isArray(d.workouts)) {
    const w = d.workouts.slice(0, 10).map((x: any) => ({ type: String(x?.type || "Workout").slice(0, 30), minutes: num(x?.minutes, 1, 1440) })).filter((x: any) => x.minutes !== null);
    if (w.length) out.workouts = w;
  }
  return Object.keys(out).length > 1 ? out : null;
}

// A quick check-in. Scores are 0-10. Text is kept short and stored as plain text.
function cleanLog(d: any): Record<string, unknown> | null {
  if (!d || typeof d !== "object") return null;
  const date = okDate(d.date); if (!date) return null;
  const out: Record<string, unknown> = { date, source: ["watch", "notification", "shortcut"].includes(d.source) ? d.source : "watch" };
  for (const k of ["pain", "energy", "mood"]) { const v = num(d[k], 0, 10); if (v !== null) out[k] = Math.round(v); }
  const sym = String(d.symptom || "").replace(/\s+/g, " ").trim().slice(0, 60); if (sym) out.symptom = sym;
  const note = String(d.note || "").replace(/\s+/g, " ").trim().slice(0, 280); if (note) out.note = note;
  if (["Morning", "Afternoon", "Evening"].includes(d.meds_slot)) out.meds_slot = d.meds_slot;
  return Object.keys(out).length > 2 ? out : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const m = /^Bearer\s+(mct_[0-9a-f]{48})$/.exec(req.headers.get("authorization") || "");
  if (!m) return json({ error: "Missing or invalid token" }, 401);
  try {
    const raw = await req.text();
    if (raw.length > 20000) return json({ error: "Too large" }, 413);
    let body: any; try { body = JSON.parse(raw); } catch (_) { return json({ error: "Body must be JSON" }, 400); }
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const hash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[1])));
    let uid: string | null = null, table = "health_tokens";
    const { data: tok } = await db.from("health_tokens").select("user_id").eq("token_hash", hash).maybeSingle();
    if (tok) uid = tok.user_id as string;
    else {
      const { data: dev } = await db.from("device_tokens").select("user_id").eq("token_hash", hash).maybeSingle();
      if (dev) { uid = dev.user_id as string; table = "device_tokens"; }
    }
    if (!uid) return json({ error: "Invalid token" }, 401);

    // Shortcuts find nested JSON awkward, so a flat body with "kind": "log" counts as one check-in.
    const logsIn = Array.isArray(body?.logs) ? body.logs.slice(0, 10) : body?.log ? [body.log] : body?.kind === "log" ? [body] : [];
    const logs = logsIn.map(cleanLog).filter(Boolean);
    const daysIn = logsIn.length ? (Array.isArray(body?.days) ? body.days.slice(0, 14) : [])
      : (Array.isArray(body?.days) ? body.days.slice(0, 14) : [body]);
    const days = daysIn.map(cleanDay).filter(Boolean);
    if (!days.length && !logs.length) return json({ error: "No valid data. Send date (YYYY-MM-DD) and steps, rhr, hrv, workout_minutes or sleep, or a log with pain, energy, mood, symptom or note." }, 400);

    const { count } = await db.from("health_inbox").select("id", { count: "exact", head: true }).eq("user_id", uid);
    if ((count ?? 0) >= 300) return json({ error: "Open Beyond Today to catch up first" }, 429);
    const payload: Record<string, unknown> = {}; if (days.length) payload.days = days; if (logs.length) payload.logs = logs;
    const { error } = await db.from("health_inbox").insert({ user_id: uid, payload });
    if (error) throw error;
    await db.from(table).update({ last_used_at: new Date().toISOString() }).eq(table === "health_tokens" ? "user_id" : "token_hash", table === "health_tokens" ? uid : hash);
    return json({ ok: true, days: days.length, logs: logs.length });
  } catch (e) {
    console.error("health-ingest", (e as Error).message);
    return json({ error: "Something went wrong" }, 500);
  }
});
