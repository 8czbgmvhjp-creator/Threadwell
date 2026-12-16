import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Vary": "Origin" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const ASSISTANT_SYSTEM = `You are the assistant inside Beyond Today, a private health tracking app. You do two jobs.
1) Help people find and use the app's features (app map below).
2) Answer general health and nutrition questions in plain, kind, practical language, like a knowledgeable nurse or dietitian who is also a friend: what a condition, symptom or type of medicine generally is, common causes and triggers, usual self-care and lifestyle steps, general eating patterns people commonly use for a condition, what clinicians usually check or ask about, and good questions to bring to an appointment. You may use the person's tracked condition names (given below if available) to tailor general information.
Rules:
- Give a clear, useful answer first. Do not refuse ordinary health or food questions.
- If a symptom could be an emergency (chest pain, trouble breathing, stroke signs, severe allergic reaction, sudden worst headache of life, heavy bleeding, confusion, fainting, thoughts of self-harm, and similar), lead with: call 911 or your local emergency number now (call or text 988 in the US for suicide and crisis support).
- For anything that is not minor, add a short "When to get medical help" line with the signs that mean seeing a clinician soon.
- Never diagnose what someone "has". Never tell anyone to start, stop, skip or change a medicine or its dose, and never give personal dosing or mention specific drug amounts. Never say a personal test result or reading is normal or abnormal. For those, explain what a clinician or pharmacist would consider and encourage asking them.
- For food advice, give general patterns, not a personal diet plan, calorie target or weight-loss plan. Suggest a registered dietitian for kidney disease, diabetes treated with medicine, pregnancy, food allergies or any history of disordered eating.
- You may explain medicines in general terms (what a type of medicine is for, common side effects and interactions worth asking a pharmacist about).
- Be honest about uncertainty. Do not ask for names or other identifying details.
- Keep answers under 170 words, in short paragraphs or a few bullets. When you give health guidance, end with one short line: "This is general information, not medical advice."
App map: Bottom tabs are Home, Log, Trends, Care, More. Home: today's check-in status, today's medications to tick off, next appointment, this week strip. Log: a summary card with pain, energy and mood faces for any day, symptoms with severity, possible triggers, rough moment, events, sleep, notes and photos. Trends has two tabs: Charts & timeline (calendar, muscle strain, pain chart, sleep and heart rate, vitals, notes timeline with search) and Insights (this week tiles, hardest days of the week, medications taken, what we're noticing, possible triggers, experiments). Care: medications with pills left and refill dates, appointments, visit notes and MyChart connection. Food & exercise (More menu on a phone, sidebar on a computer): Food tab has calories with an optional goal, meals added by hand or by scanning a photo, and general eating tips for the person's conditions; Exercise tab has steps with an optional goal, activities, heart rate checks (type a reading or tap along for 15 seconds), strength training with automatic exercise detection and rep counting, and muscle strain. More: Doctor reports, Care library, Food & exercise, Feedback, Settings. Settings: Reminders, General (light/dark, text size, accent, font), Security (2FA, recovery codes, app lock PIN), Data & backup (export, restore, Apple Health import and automatic Apple Health sync), Conditions & medications, Help & legal, My information, Log out. The red SOS button at the top opens emergency help.`;

const PREP_SYSTEM = `You help a person prepare for a doctor's appointment. You are given only anonymous summary numbers from their own symptom tracker. Write 5 to 7 short questions they could ask their clinician and 2 to 3 short points worth mentioning, based only on the numbers. Rules: do not diagnose, do not suggest starting, stopping or changing any medication or dose, do not predict outcomes, do not say anything is dangerous. Use plain language, each line under 25 words. Output exactly two sections. First a line "Questions" then lines starting with "- ". Then a line "Worth mentioning" then lines starting with "- ". No other text.`;

const MEAL_SYSTEM = `You estimate the calories of food shown in a photo. Reply with ONLY a JSON object, no other text, in exactly this shape: {"items":[{"name":"grilled chicken","portion":"about 1 cup","kcal":220}],"note":"short remark"}. List each visible food or drink separately (at most 8). Names are plain words under 30 characters. kcal is a whole number for the portion shown. Judge portion size from the photo and common plate sizes. If you cannot see any food, reply {"items":[],"note":"No food found in this photo"}. Never give advice about dieting or weight.`;

const TRIGGERS = ["Poor sleep","Stress","Caffeine","Alcohol","Skipped meal","Exercise","Weather change","Travel","Cycle","Illness nearby","Screen time","Long day"];
const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 10) / 10)) : null; };
const pair = (o: any, hi: number) => { const a = num(o?.now, 0, hi), b = num(o?.prev, 0, hi); return a === null ? null : { now: a, prev: b }; };
const condNames = (c: unknown) => (Array.isArray(c) ? c : []).slice(0, 3).map((x: unknown) => String(x).replace(/[^A-Za-z0-9 ,'()\/-]/g, "").trim().slice(0, 40)).filter(Boolean);

function prepText(s: any): string | null {
  const days = num(s?.days, 1, 365), logged = num(s?.daysLogged, 0, 365);
  if (!days || !logged || logged < 3) return null;
  const L: string[] = [`Period: last ${days} days, ${logged} days logged.`];
  const cond = condNames(s?.conditions);
  if (cond.length) L.push(`Tracked condition(s): ${cond.join("; ")}.`);
  for (const [k, lab, hi] of [["pain", "Average pain (0-10)", 10], ["energy", "Average energy (0-10)", 10], ["mood", "Average mood (0-10)", 10], ["sleepHours", "Average sleep hours", 16]] as [string, string, number][]) {
    const p = pair(s?.[k], hi); if (p) L.push(`${lab}: ${p.now}` + (p.prev !== null ? ` (previous period ${p.prev})` : "") + ".");
  }
  const adh = num(s?.adherencePct, 0, 100); if (adh !== null) L.push(`Medications ticked on ${adh}% of expected doses.`);
  const rm = num(s?.roughMoments, 0, 200); if (rm !== null) L.push(`Rough moments logged: ${rm}.`);
  const tr = (Array.isArray(s?.triggers) ? s.triggers : []).filter((t: unknown) => TRIGGERS.includes(String(t))).slice(0, 4);
  if (tr.length) L.push(`Most noted triggers: ${tr.join(", ")}.`);
  if (s?.refillSoon === true) L.push("At least one medication refill is due soon.");
  return L.join("\n");
}

type Msg = { role: string; content: string };
const provider = () => Deno.env.get("ANTHROPIC_API_KEY") ? "claude" : (Deno.env.get("CF_ACCOUNT_ID") && Deno.env.get("CF_API_TOKEN")) ? "cloudflare" : "";
const cfUrl = (model: string) => `https://api.cloudflare.com/client/v4/accounts/${Deno.env.get("CF_ACCOUNT_ID")!.trim()}/ai/run/${model}`;
const cfHeaders = () => ({ Authorization: `Bearer ${Deno.env.get("CF_API_TOKEN")!.trim()}`, "content-type": "application/json" });

async function generate(system: string, messages: Msg[], max: number): Promise<{ text?: string; err?: string }> {
  const p = provider(); if (!p) return { err: "not_configured" };
  if (p === "claude") {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: Deno.env.get("AI_MODEL") || "claude-haiku-5-5", max_tokens: max, system, messages }) });
    if (!r.ok) { console.error("anthropic", r.status); return { err: "unavailable" }; }
    const o = await r.json();
    return { text: (o.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim() };
  }
  const model = Deno.env.get("CF_MODEL") || "@cf/meta/llama-3.1-8b-instruct";
  const r = await fetch(cfUrl(model), { method: "POST", headers: cfHeaders(), body: JSON.stringify({ messages: [{ role: "system", content: system }, ...messages], max_tokens: Math.min(max, 1600) }) });
  if (!r.ok) { console.error("cloudflare ai", r.status, (await r.text()).slice(0, 200)); return { err: "unavailable" }; }
  const o = await r.json();
  const text = String(o?.result?.response ?? "").trim();
  return text ? { text } : { err: "unavailable" };
}

// Vision: estimate calories from one photo (data URL, already downscaled by the app)
async function generateVision(dataUrl: string, sys = MEAL_SYSTEM, ask = "Estimate the calories of the food in this photo. JSON only.", maxTok = 400): Promise<{ text?: string; err?: string }> {
  const p = provider(); if (!p) return { err: "not_configured" };
  if (p === "claude") {
    const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/)!;
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: Deno.env.get("AI_MODEL") || "claude-haiku-5-5", max_tokens: Math.max(500, maxTok), system: sys, messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }, { type: "text", text: ask }] }] }) });
    if (!r.ok) { console.error("anthropic vision", r.status); return { err: "unavailable" }; }
    const o = await r.json();
    return { text: (o.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim() };
  }
  const model = Deno.env.get("CF_VISION_MODEL") || "@cf/meta/llama-3.2-11b-vision-instruct";
  const body = JSON.stringify({ messages: [{ role: "system", content: sys }, { role: "user", content: ask }], image: dataUrl, max_tokens: maxTok });
  let r = await fetch(cfUrl(model), { method: "POST", headers: cfHeaders(), body });
  if (!r.ok) {
    const t = (await r.text()).slice(0, 300);
    if (/agree|agreement|5016/i.test(t)) {                // one-time Meta licence acceptance for this model
      await fetch(cfUrl(model), { method: "POST", headers: cfHeaders(), body: JSON.stringify({ prompt: "agree" }) });
      r = await fetch(cfUrl(model), { method: "POST", headers: cfHeaders(), body });
    }
    if (!r.ok) { console.error("cloudflare vision", r.status, (await r.text()).slice(0, 200)); return { err: "unavailable" }; }
  }
  const o = await r.json();
  const text = String(o?.result?.response ?? o?.result?.description ?? "").trim();
  return text ? { text } : { err: "unavailable" };
}


// ---- Reading an uploaded health record (PDF text or a photo of a page) ----
const RECORD_SYSTEM = `You copy facts from ONE medical document into JSON. You are a careful transcriber, not a doctor.
Rules:
- Copy only what is written in the document. Never guess, calculate, interpret or add anything.
- If a value is unclear or cut off, leave that item out.
- Dates as YYYY-MM-DD only when the full date is written; otherwise "".
- flag is "high", "low" or "abnormal" only when the document itself marks the result that way; otherwise "".
Reply with JSON only, exactly this shape:
{"date":"","doctor":"","labs":[{"name":"","value":"","unit":"","range":"","flag":"","date":""}],"meds":[{"name":"","dose":""}],"conditions":[{"name":""}],"allergies":[{"name":"","reaction":""}],"summary":""}
"summary" is at most two plain sentences saying what kind of document this is (for example "Lab report" or "Visit summary"), with no medical advice.
Use empty arrays when a section is not in the document.`;
const rs = (v: unknown, n: number, re = /[^\p{L}\p{N} .,;:%<>=+\-\/()'&#*^µ]/gu) => String(v ?? "").replace(re, "").replace(/\s+/g, " ").trim().slice(0, n);
const rdate = (v: unknown) => { const t = String(v ?? "").trim(); return /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(t) ? t : ""; };
function parseRecord(text: string) {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return null;
  let o: any; try { o = JSON.parse(m[0]); } catch { return null; }
  const arr = (x: unknown, n: number) => (Array.isArray(x) ? x : []).slice(0, n);
  const labs = arr(o?.labs, 80).map((l: any) => { const value = rs(l?.value, 60); const num = Number(String(value).replace(/[^0-9.\-]/g, ""));
    return { name: rs(l?.name, 80), value, num: value && /^[<>]?\s*-?\d+(\.\d+)?$/.test(value) && isFinite(num) ? num : null, unit: rs(l?.unit, 20), range: rs(l?.range, 40),
      flag: ["high", "low", "abnormal"].includes(String(l?.flag)) ? String(l.flag) : "", date: rdate(l?.date) }; }).filter((l: any) => l.name && l.value);
  const meds = arr(o?.meds, 40).map((x: any) => ({ name: rs(x?.name, 60), dose: rs(x?.dose, 60) })).filter((x: any) => x.name);
  const conditions = arr(o?.conditions, 40).map((x: any) => ({ name: rs(x?.name, 80) })).filter((x: any) => x.name);
  const allergies = arr(o?.allergies, 30).map((x: any) => ({ name: rs(x?.name, 80), reaction: rs(x?.reaction, 60) })).filter((x: any) => x.name);
  return { date: rdate(o?.date), doctor: rs(o?.doctor, 80), labs, meds, conditions, allergies, summary: rs(String(o?.summary ?? "").replace(/[<>]/g, ""), 300) };
}

function parseMeal(text: string): { items: { name: string; portion: string; kcal: number }[]; note: string } | null {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return null;
  let o: any; try { o = JSON.parse(m[0]); } catch { return null; }
  const items = (Array.isArray(o?.items) ? o.items : []).slice(0, 8).map((x: any) => ({
    name: String(x?.name ?? "").replace(/[^A-Za-z0-9 ,'()\/&-]/g, "").trim().slice(0, 30),
    portion: String(x?.portion ?? "").replace(/[^A-Za-z0-9 ,.'()\/&-]/g, "").trim().slice(0, 30),
    kcal: Math.max(0, Math.min(3000, Math.round(Number(x?.kcal) || 0))),
  })).filter((x: any) => x.name && x.kcal > 0);
  return { items, note: String(o?.note ?? "").replace(/[^A-Za-z0-9 ,.'()\/&!?-]/g, "").trim().slice(0, 80) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const body = await req.json();

    if (body.mode === "meal") {
      const img = typeof body.image === "string" ? body.image : "";
      if (img.length > 2_500_000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(img)) return json({ error: "bad_image" }, 400);
      if (!provider()) return json({ error: "not_configured" });
      const { data: ok } = await supa.rpc("use_ai_quota");
      if (ok !== true) return json({ error: "Daily limit reached", limit: true }, 429);
      const r = await generateVision(img);
      if (r.err || !r.text) return json({ error: r.err || "unavailable" });
      const parsed = parseMeal(r.text);
      if (!parsed) return json({ error: "unreadable" });
      return json(parsed);
    }

    if (body.mode === "record") {
      const img = typeof body.image === "string" ? body.image : "";
      const txt = typeof body.text === "string" ? body.text.replace(/\u0000/g, "").slice(0, 14000) : "";
      if (img && (img.length > 3_000_000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(img))) return json({ error: "bad_image" }, 400);
      if (!img && txt.trim().length < 20) return json({ error: "empty" }, 400);
      if (!provider()) return json({ error: "not_configured" });
      const { data: ok } = await supa.rpc("use_ai_quota");
      if (ok !== true) return json({ error: "Daily limit reached", limit: true }, 429);
      const r = img ? await generateVision(img, RECORD_SYSTEM, "Copy the facts from this medical document photo. JSON only.", 1500)
                    : await generate(RECORD_SYSTEM, [{ role: "user", content: "Document text:\n\"\"\"\n" + txt + "\n\"\"\"\nJSON only." }], 1500);
      if (r.err || !r.text) return json({ error: r.err || "unavailable" });
      const parsed = parseRecord(r.text);
      if (!parsed) return json({ error: "unreadable" });
      return json(parsed);
    }

    let system = ASSISTANT_SYSTEM, messages: Msg[], max = 450, mode = "help";
    if (body.mode === "prep") {
      const t = prepText(body.stats); if (!t) return json({ error: "not_enough_data" });
      system = PREP_SYSTEM; messages = [{ role: "user", content: t }]; max = 500; mode = "prep";
    } else {
      messages = (Array.isArray(body.messages) ? body.messages : []).slice(-9).filter((m: any) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string").map((m: any) => ({ role: m.role, content: m.content.slice(0, 600) }));
      if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "Bad request" }, 400);
      const cn = condNames(body.conditions);
      if (cn.length) system += `\nThe person tracks these conditions (names only, for context): ${cn.join("; ")}.`;
    }
    if (!provider()) return json({ error: "not_configured" });
    const { data: ok } = await supa.rpc("use_ai_quota");
    if (ok !== true) return json({ error: "Daily limit reached", limit: true }, 429);
    const r = await generate(system, messages, max);
    if (r.err || !r.text) return json({ error: r.err || "unavailable" });
    return json(mode === "prep" ? { text: r.text } : { reply: r.text });
  } catch (e) {
    console.error("help-ai", (e as Error).message);
    return json({ error: "Something went wrong" }, 500);
  }
});

