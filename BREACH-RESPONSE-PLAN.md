# Breach response plan (FTC Health Breach Notification Rule, 16 CFR Part 318)

Beyond Today is a health app outside HIPAA, so the FTC Health Breach Notification Rule applies. A "breach" is any
unauthorized acquisition **or unauthorized disclosure** of identifiable health information, including sharing data
with a third party without the user's permission. Contact: akhil@beyondtoday.app

## 1. Detect
- Admin alerts: the scheduled integrity check and the "needs a look" push alert.
- Check the Supabase security advisor and the function logs at least monthly, and after every release.
- Treat as a possible breach: unexpected access in the audit log, a leaked key or secret, a bug that showed one
  user's data to another, or any data sent to a service the privacy page doesn't list.

## 2. Contain (same day)
- Rotate the affected keys (Supabase service key, VAPID keys, health-record and wearable client secrets).
- Turn off the affected feature or function, and revoke tokens: disconnect health records and devices, revoke share links.
- Keep the evidence: export the relevant logs before anything rotates out.

## 3. Assess (within a few days)
- What data was involved, for which users, and from when to when.
- Was it "unsecured"? Data encrypted in line with HHS guidance, with keys that weren't exposed, is not covered.
- Count the affected people, and count them per state (this matters for media notice).

## 4. Notify (no later than 60 calendar days after discovery)
| Who | When | How |
|---|---|---|
| Each affected person | Without unreasonable delay, max 60 days | Email (contact email) and an in-app notice |
| FTC, 500 or more people | At the same time as notifying people, max 60 days | FTC online breach form |
| FTC, fewer than 500 people | Log it; report within 60 days after the end of the calendar year | FTC online breach form |
| Media, 500 or more residents of one state | Max 60 days | Major media outlets in that state |

The notice to people must cover:
- what happened, with the date of the breach and the date it was discovered
- what information was involved
- the full name of any third party that received the data
- what people can do to protect themselves
- what Beyond Today is doing about it
- how to reach us (two or more ways)

## 5. Afterwards
- Fix the root cause, add a test for it, and write a short note on what changed.
- Review this plan once a year.

*This plan is a practical checklist, not legal advice.*
