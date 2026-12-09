// Service worker: the minimum that makes this installable, and NOTHING more.
//
// READ THIS BEFORE ADDING CACHING. This app is edited live by an AI agent and
// redeployed constantly. A normal cache-first worker would serve the OLD build
// after every change, so the user asks for something, we ship it, and their
// phone still shows yesterday's app. That is far worse than having no worker at
// all, and it looks exactly like "the agent ignored me".
//
// So: network ALWAYS wins and NOTHING is cached, so nothing can go stale. This
// app needs a connection. When a page load fails (tunnel, plane, dead wifi) the
// worker shows the small self-contained page below with a retry button, instead
// of a browser error or a half-styled copy of the app whose CSS and JS are not
// cached. A waking or error response from the server is passed through as-is.
const OFFLINE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<title>Offline</title><style>' +
  'body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:1.5rem;' +
  'background:#0a0a0f;color:#fff;font:16px/1.5 system-ui,-apple-system,sans-serif;text-align:center}' +
  'p{color:#9ca3af;margin:.5rem 0 1.25rem}h1{font-size:1.25rem;margin:0}' +
  'button{min-height:44px;padding:0 1.5rem;border:0;border-radius:10px;background:#a78bfa;color:#0a0a0f;font:inherit;font-weight:600}' +
  '</style></head><body><main><h1>You are offline</h1><p>This app needs a connection. Check your signal and try again.</p>' +
  '<button onclick="location.reload()">Try again</button></main></body></html>';

self.addEventListener('install', () => {
  // Take over immediately instead of waiting for every tab to close, so a
  // redeploy is live on the next load rather than the next cold start.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // This worker keeps no cache. Older versions kept an app-shell copy, so drop
  // every cache on this origin (it deletes by name, all of them).
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only navigations are handled. CSS, JS, images and API calls go straight to
  // the network with no interception, which is what keeps edits instant.
  if (request.mode !== 'navigate') return;

  event.respondWith(
    fetch(request).catch(() => new Response(OFFLINE_HTML, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    }))
  );
});
