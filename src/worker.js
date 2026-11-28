// Beyond Today: Cloudflare Worker in front of the static app in /public.
// Every request runs through here first (see wrangler.jsonc), then the file is served from ASSETS.
// Health data never touches this Worker; it lives in Supabase.

const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(self), geolocation=(self), bluetooth=(self), accelerometer=(self), gyroscope=(self), clipboard-write=(self), microphone=(), payment=(), usb=()',
};

// Old addresses that should land on the app
const REDIRECTS = {
  '/tracker.html': '/',
  '/app': '/',
  '/privacy': '/terms.html#privacy',
  '/terms': '/terms.html',
  '/docs': '/docs.html',
};

function withHeaders(res, extra = {}) {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!h.has(k)) h.set(k, v);
  if (!h.has('Content-Security-Policy')) h.set('Content-Security-Policy', "frame-ancestors 'none'");
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // www.beyondtoday.app -> beyondtoday.app (only if www is ever attached to this Worker)
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }

    const to = REDIRECTS[url.pathname.replace(/\/+$/, '') || '/'];
    if (to && url.pathname !== '/') return Response.redirect(new URL(to, url.origin).toString(), 301);

    // Tiny status check for uptime monitors: no user data, no secrets.
    if (url.pathname === '/api/health') {
      return withHeaders(new Response(JSON.stringify({ ok: true, app: 'Beyond Today', version: env.APP_VERSION || null }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }));
    }
    if (url.pathname.startsWith('/api/')) {
      return withHeaders(new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
    }

    const res = await env.ASSETS.fetch(request);
    // The app page and service worker must always be re-checked so updates show up right away
    const p = url.pathname;
    const noCache = p === '/' || p === '/index.html' || p === '/sw.js';
    return withHeaders(res, noCache ? { 'Cache-Control': 'no-cache' } : {});
  },
};
