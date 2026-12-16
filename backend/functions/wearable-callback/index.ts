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

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const app = Deno.env.get("APP_URL") || "https://beyondtoday.app/";
  const back = (q: string) => Response.redirect(app + (app.includes("?") ? "&" : "?") + "wearable=" + q, 302);
  const code = u.searchParams.get("code"), state = u.searchParams.get("state");
  if (u.searchParams.get("error") || !code || !state) return back("denied");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: st } = await db.from("wearable_oauth_state").select("user_id,provider,verifier,created_at").eq("state", state).maybeSingle();
  if (!st || Date.now() - Date.parse(st.created_at) > 10 * 60 * 1000) return back("expired");
  await db.from("wearable_oauth_state").delete().eq("state", state);
  const p = prov(st.provider);
  if (!p || !ready(p)) return back("failed");
  try {
    const params: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: REDIRECT() };
    if (p.pkce) params.code_verifier = st.verifier;
    const t = await tokenCall(p, params);
    if (!t.access_token) return back("failed");
    const { error } = await db.rpc("wearable_save_tokens", { p_user: st.user_id, p_provider: p.id, p_access: t.access_token, p_refresh: t.refresh_token || "",
      p_expires: new Date(Date.now() + (t.expires_in || 3600) * 1000).toISOString(), p_scope: t.scope || "" });
    if (error) { console.error("save wearable tokens", error.message); return back("failed"); }
    return back("connected");
  } catch (e) { console.error("wearable callback", (e as Error).message); return back("failed"); }
});
