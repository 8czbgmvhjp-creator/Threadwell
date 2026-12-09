# Health record connections

Patients search for their hospital or clinic in **Care → Visit notes & medication changes** and sign in on that
organization's own patient portal. The backend (`backend/functions/mychart-connect` and `mychart-callback`) supports
these companies. **A company only shows up in the search once its secrets are added** in Supabase → Edge Functions → Secrets.

Same for every company:
- Redirect URL: `https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/mychart-callback`
- JWK Set URL (if they ask for a public key): `https://beyondtoday.app/jwks.json`
- App type: patient-facing, standalone launch, read-only

| Company | Secrets to add | Hospital/practice list | Notes |
|---|---|---|---|
| Epic MyChart | `EPIC_CLIENT_ID`, `EPIC_PRIVATE_KEY`, `EPIC_KEY_ID`, `EPIC_ENV=production` | open.epic.com (automatic) | Live |
| athenahealth | `ATHENA_CLIENT_ID`, `ATHENA_CLIENT_SECRET` (+ `ATHENA_ENV=preview` for test credentials) | One shared entry | |
| Oracle Health (Cerner) | `ORACLE_CLIENT_ID` (+ `ORACLE_CLIENT_SECRET` if given) | Oracle's published list (automatic) | Each hospital may need to enable the app |
| NextGen | `NEXTGEN_CLIENT_ID` (+ `NEXTGEN_CLIENT_SECRET` if given) | NextGen's published list (automatic) | |
| Veradigm | `VERADIGM_CLIENT_ID` (+ `VERADIGM_CLIENT_SECRET` if given) | Veradigm's published list (automatic) | |
| eClinicalWorks | `ECW_CLIENT_ID`, `ECW_DIRECTORY_URL` | Needs a downloadable endpoint list URL | |
| MEDITECH | `MEDITECH_CLIENT_ID`, `MEDITECH_CLIENT_SECRET`, `MEDITECH_DIRECTORY_URL` | Needs a downloadable endpoint list URL | |
| Medicare (Blue Button 2.0) | `MEDICARE_CLIENT_ID`, `MEDICARE_CLIENT_SECRET` (+ `MEDICARE_ENV=sandbox` for test credentials) | One shared entry | Brings in prescription fills from claims, no visit notes |
| VA Lighthouse | `VA_CLIENT_ID` (+ `VA_CLIENT_SECRET` if given, `VA_ENV=sandbox` for test credentials) | One shared entry | |

Optional per company (prefix `P`): `P_PRIVATE_KEY` / `P_KEY_ID` (otherwise the Epic key is reused for key-based sign-in),
`P_SCOPES`, `P_FHIR_BASE`, `P_SECRET_MODE=post` (send the secret in the form body instead of HTTP Basic).

The copies in `backend/functions/` are reference copies (deliberately not in a `supabase/` folder, so Supabase’s GitHub integration never auto-deploys them; the callback must keep JWT verification off).

## Public clients (no secret)
Oracle Health patient apps get a Client ID only. The backend uses the public-client flow (client_id + PKCE) for Oracle by default. Any company can be forced with `P_AUTH` = `public` | `secret` | `key`.

## Labs, health conditions and allergies
Sync also reads lab results (Observation, laboratory), the problem list (Condition) and allergies (AllergyIntolerance).
A hospital that has not granted these just returns nothing; the rest of the sync still works.
The extra scopes are only requested once that company's app registration includes those APIs, by setting
`P_CLINICAL` = `1` (for example `EPIC_CLINICAL`, `ORACLE_CLINICAL`, `ECW_CLINICAL`, `ATHENA_CLINICAL`).
Patients who connected before need to reconnect once to grant the new access.

## Watches and wearables
**Log from the watch.** `health-ingest` takes quick check-ins (`{ "kind": "log", "date", "pain", "energy", "mood", "symptom", "note" }`) with a personal token.
Apple Watch users make a Shortcut (steps are in the app under Fitness → Watch & devices). Android and Wear OS users get
**Pain low / Pain high** buttons on the daily check-in and **Taken** on medicine reminders; the phone keeps its own device token.

**Direct connections** (`wearable-connect` + `wearable-callback`, redirect `https://xebaboioiydakvjbqvhq.supabase.co/functions/v1/wearable-callback`):
| Provider | Secrets | Notes |
|---|---|---|
| Google Health (Fitbit, Pixel Watch) | `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET` | Google Cloud project with the Google Health API enabled. Scopes are "restricted": up to 100 test users before Google's review. |
| Oura | `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET` | 10 users before Oura approval. Oura's terms limit sending its data to AI. |
Garmin isn't included: Garmin paused new developer applications. Samsung Galaxy Watch has no web API.
