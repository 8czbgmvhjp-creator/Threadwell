import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Answers a question about the person's OWN tracked data. The app sends a short summary it builds on the device
// (only after the person opts in). We do not store the summary or the answer.
const cors = { "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Vary": "Origin" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = `You answer questions about one person's own health-tracking data, shown below as a summary they chose to share.
Rules:
- Use ONLY the data given. If the data cannot answer the question, say so plainly and suggest what they could track.
- Quote dates and numbers from the data when you can (for example "pain averaged 5.2 in the 2 weeks after 2026-11-03").
- Describe patterns as patterns, not causes. Say when there are too few days to be sure.
- Never diagnose. Never tell them to start, stop, skip or change a medicine or dose. Never say a lab result is normal or abnormal beyond any flag shown in the data. For those, suggest asking their doctor or pharmacist.
- If anything sounds like an emergency, tell them to call 911 or their local emergency number.
- Keep the answer under 150 words, plain language, short paragraphs or a few bullets. End with: "Patterns in your data, not medical advice."`;

function provider() { return Deno.env.get("CF_ACCOUNT_ID") && Deno.env.get("CF_API_TOKEN") ? "cloudflare" : ""; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const body = await req.json().catch(() => ({}));
    const q = String(body?.question ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const data = String(body?.summary ?? "").replace(/\u0000/g, "").slice(0, 10000);
    if (q.length < 3 || data.length < 20) return json({ error: "Bad request" }, 400);
    if (!provider()) return json({ error: "not_configured" });
    const { data: ok } = await supa.rpc("use_ai_quota");
    if (ok !== true) return json({ error: "Daily limit reached", limit: true }, 429);
    const model = Deno.env.get("CF_MODEL") || "@cf/meta/llama-3.1-8b-instruct";
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${Deno.env.get("CF_ACCOUNT_ID")!.trim()}/ai/run/${model}`, {
      method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("CF_API_TOKEN")!.trim()}`, "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "system", content: SYSTEM }, { role: "user", content: "My data:\n" + data + "\n\nMy question: " + q }], max_tokens: 450 }),
    });
    if (!r.ok) { console.error("ask-data ai", r.status); return json({ error: "unavailable" }); }
    const o = await r.json();
    const text = String(o?.result?.response ?? "").trim().slice(0, 2000);
    return text ? json({ reply: text }) : json({ error: "unavailable" });
  } catch (e) {
    console.error("ask-data", (e as Error).message);
    return json({ error: "Something went wrong" }, 500);
  }
});

