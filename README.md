# Beyond Today

*Better than yesterday.* A private, phone-first tracker for people living with chronic conditions.
Live at **https://beyondtoday.app**.

## What's here

| Path | What it is |
|---|---|
| `public/` | The app itself (HTML, CSS, JS, service worker, logo, docs and terms pages) |
| `src/worker.js` | Cloudflare Worker: security headers, redirects, `/api/health`, then serves `public/` |
| `wrangler.jsonc` | Cloudflare config |
| `tests/` | Smoke tests (Playwright) |
| `archive/` | The first prototype, kept for reference (not served) |

Health data is stored in Supabase (encrypted, row-level security). Nothing health-related is stored in Cloudflare.

## Deploying

Pushes to `main` deploy automatically through Cloudflare Workers Builds (Git integration).
Manual deploy: `npm install` then `npx wrangler deploy`.

When you change app files, bump the version in **both** `public/sw.js` (`const V`) and the `?v=` in `public/index.html`.

## Tests

```
npm test
```
