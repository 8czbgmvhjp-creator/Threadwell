# Tests

Quick check that the app still works after any change. It opens the app in demo mode in a real browser,
clicks through every screen, and fails if any file is broken or any JavaScript error appears.

One-time setup (needs Node.js):
    npm i playwright
    npx playwright install chromium

Run from the site folder:
    node tests/smoke.test.js

The tests also cover sign-up and login using a fake backend (tests/fake-supabase.js), so they never touch your real database.

Look for "0 failed" at the end. Run it before every upload to Cloudflare.

When you change style.css or app.js, change the version in three places so phones pick up the new files:
the two `?v=` tags in index.html and `const V` in sw.js (they must match, and the test checks this).

The `_headers` file in the site folder adds security headers on Cloudflare. Upload it with the other files; the test checks it exists.
