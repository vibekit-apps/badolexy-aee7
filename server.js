// Zero-dependency server: static files from public/, JSON API from the
// `routes` table below. No npm install needed, so the first build is fast.
// Add express later if you actually need it.
const http = require('http');
const fs = require('fs');
const path = require('path');

const owner = require('./lib/owner');
const store = require('./lib/store');
// mobile-only: begin (blank's server.js has none of this; check:tplserver strips it to compare the rest)
const auth = require('./lib/auth');
const items = require('./lib/items');
const profile = require('./lib/profile');
const PRIVATE = { 'Cache-Control': 'private, no-store' };
const crypto = require('crypto');
const failures = new Map();
function customer(req) { const u = auth.userFor(req); if (!u) throw Object.assign(new Error('Please sign in first'), { status: 401 }); return u; }
function rate(req, key, limit = 12) { const ip = req.socket.remoteAddress || 'unknown'; const k = key + ':' + ip; const now = Date.now(); let r = failures.get(k); if (!r || r.until < now) r = { count: 0, until: now + 15 * 60 * 1000 }; if (++r.count > limit) throw Object.assign(new Error('Too many attempts. Please try again later.'), { status: 429 }); failures.set(k, r); }
function clean(s, max) { return String(s || '').trim().slice(0, max); }
function audit(action, detail) { const rows = store.read('audit'); rows.push({ id: crypto.randomUUID(), action, detail: clean(detail, 200), at: new Date().toISOString() }); store.write('audit', rows.slice(-2000)); }
function ticketView(t) { return { id: t.id, category: t.category, subject: t.subject, message: t.message, photo: t.photo || null, status: t.status, createdAt: t.createdAt, replies: t.replies || [] }; }
// mobile-only: end

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// ── API routes ────────────────────────────────────────────────────────
// Key is "METHOD /path". Handlers get (req, res) and may be async.
// Anything not matched here falls through to the static files in public/.
//
//   'GET /api/items':  (req, res) => json(res, store.read('items')),
//   'POST /api/items': async (req, res) => {
//     const item = await readBody(req);
//     json(res, store.write('items', [...store.read('items'), item]), 201);
//   },
//
// What visitors leave for the owner (bookings, orders, messages, their names,
// phones and emails) is for the owner's eyes only, even in an app with no
// sign-in: wrap the route that lists it in ownerOnly.
//   'GET /api/bookings': ownerOnly((req, res) => json(res, store.read('bookings'))),
// The page asks GET /api/owner/me; { owner: false } shows a "Sign in as owner"
// link to /api/owner/start instead of the list (target="_blank" when
// window.top !== window: in the VibeKit preview frame the browser drops this
// app's cookies). VibeKit confirms the owner, so
// there is no password to invent.
const routes = {
  ...require('./features/loader').routes({ json, readBody, ownerOnly, store, owner }),
  'GET /health': (req, res) => json(res, { status: 'ok', uptime: process.uptime() }),

  // The owner signs in through VibeKit (lib/owner.js). Only on the app's own
  // VibeKit address, never a custom domain.
  'GET /api/owner/start': (req, res) => {
    const started = owner.start(req);
    if (!started) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Owner sign-in works on this app\'s own VibeKit address (the one ending in .vibekit.page). Open the app there and try again.');
    }
    res.writeHead(302, { Location: started.location, 'Set-Cookie': started.setCookie });
    res.end();
  },
  // The platform returns the owner to exactly this path, code in the hash.
  'GET /vk-owner': (req, res) => {
    const file = path.join(PUBLIC, 'vk-owner.html');
    sendFile(res, file, fs.readFileSync(file));
  },
  'POST /api/owner/redeem': async (req, res) => {
    if (!owner.sameOrigin(req)) return json(res, { error: 'Open the owner link again' }, 403);
    const { code } = await readBody(req);
    json(res, { ok: true }, 200, { 'Set-Cookie': await owner.redeem(req, code) });
  },
  'GET /api/owner/me': (req, res) => json(res, { owner: owner.isOwner(req), look: owner.isLook(req) }),
  'POST /api/owner/signout': ownerOnly((req, res) => json(res, { ok: true }, 200, { 'Set-Cookie': owner.signOut(req) })),
  // mobile-only: begin

  // The example list (lib/items.js). Nobody but a signed-in user (their own rows)
  // or the owner (theirs) can read or write it: replace it with the app's data,
  // keep that rule. The answers depend on who asks, so nothing may cache them.
  // The starter's example list is not part of this app.

  // Accounts for the app's own users (lib/auth.js), optional: the page keeps the
  // returned token and sends it as Authorization: Bearer (api() in public/app.js).
  'POST /api/auth/signup': async (req, res) => {
    rate(req, 'signup'); const b = await readBody(req); const hash = crypto.createHash('sha256').update(String(b.invite || '')).digest('hex');
    const invites = store.read('invites', [], { strict: true }); const invitation = invites.find(i => i.hash === hash && !i.usedAt && i.expiresAt > Date.now() && i.email === String(b.email || '').trim().toLowerCase());
    if (!invitation) return json(res, { error: 'A valid invitation for this email is required.' }, 403, PRIVATE);
    try { const result = auth.signup(b); invitation.usedAt = Date.now(); store.write('invites', invites); json(res, result, 201, PRIVATE); } catch (e) { json(res, { error: e.message }, e.status || 400, PRIVATE); }
  },
  'POST /api/auth/login': async (req, res) => {
    rate(req, 'login'); try { json(res, auth.login(await readBody(req)), 200, PRIVATE); } catch (e) { json(res, { error: e.message }, e.status || 401, PRIVATE); }
  },
  'GET /api/tickets': (req, res) => { const u = customer(req); json(res, store.read('tickets', [], { strict: true }).filter(t => t.userId === u.id).map(ticketView).reverse(), 200, PRIVATE); },
  'POST /api/tickets': async (req, res) => { const u = customer(req); rate(req, 'ticket', 30); const b = await readBody(req); const subject = clean(b.subject, 120), message = clean(b.message, 4000), category = clean(b.category, 40); if (!subject || !message || !['Numbers','SMS','Billing','Account','Abuse report','Other'].includes(category)) return json(res, { error: 'Please complete all ticket fields.' }, 400, PRIVATE); const photo = b.photo || null; if (photo && (typeof photo !== 'string' || photo.length > 1400000 || !/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(photo))) return json(res, { error: 'Please choose a smaller supported image.' }, 400, PRIVATE); const t = { id: crypto.randomUUID(), userId: u.id, email: u.email, category, subject, message, photo, status: 'Open', createdAt: new Date().toISOString(), replies: [] }; const rows = store.read('tickets', [], { strict: true }); rows.push(t); store.write('tickets', rows); json(res, ticketView(t), 201, PRIVATE); },
  'POST /api/tickets/reply': async (req, res) => { const u = customer(req); const b = await readBody(req); const rows = store.read('tickets', [], { strict: true }); const t = rows.find(x => x.id === b.id && x.userId === u.id); const text = clean(b.text, 4000); if (!t || !text) return json(res, { error: 'Ticket or reply not found.' }, 400, PRIVATE); if (t.status === 'Closed') return json(res, { error: 'This ticket is closed.' }, 400, PRIVATE); t.replies.push({ by: 'Customer', text, at: new Date().toISOString() }); t.status = 'Open'; store.write('tickets', rows); json(res, ticketView(t), 200, PRIVATE); },
  'GET /api/owner/tickets': ownerOnly((req, res) => json(res, store.read('tickets', [], { strict: true }).map(t => ({ ...ticketView(t), email: t.email })).reverse(), 200, PRIVATE)),
  'POST /api/owner/tickets': ownerOnly(async (req, res) => { const b = await readBody(req); const rows = store.read('tickets', [], { strict: true }); const t = rows.find(x => x.id === b.id); if (!t) return json(res, { error: 'Ticket not found.' }, 404, PRIVATE); const status = clean(b.status, 40); if (!['Open','In Progress','Waiting for Customer','Resolved','Closed'].includes(status)) return json(res, { error: 'Invalid status.' }, 400, PRIVATE); const text = clean(b.text, 4000); if (text) t.replies.push({ by: 'Support', text, at: new Date().toISOString() }); t.status = status; store.write('tickets', rows); audit('ticket updated', t.id); json(res, { ...ticketView(t), email: t.email }, 200, PRIVATE); }),
  'POST /api/owner/invite': ownerOnly(async (req, res) => { const b = await readBody(req); const email = clean(b.email, 254).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, { error: 'Enter a valid email address.' }, 400, PRIVATE); const code = crypto.randomBytes(32).toString('hex'); const rows = store.read('invites', [], { strict: true }); rows.push({ hash: crypto.createHash('sha256').update(code).digest('hex'), email, expiresAt: Date.now() + 7 * 864e5 }); store.write('invites', rows); audit('invitation created', email); json(res, { code }, 201, PRIVATE); }),
  'GET /api/owner/audit': ownerOnly((req, res) => json(res, store.read('audit', [], { strict: true }).slice(-100).reverse(), 200, PRIVATE)),
  'GET /api/availability': (req, res) => json(res, { provider: 'pending approval and integration', inventory: [], payments: 'No approved pricing or checkout is available.' }, 200, PRIVATE),
  'POST /api/auth/logout': (req, res) => { auth.logout(req); json(res, { ok: true }, 200, PRIVATE); },
  'GET /api/auth/me': (req, res) => {
    const user = auth.userFor(req);
    return user ? json(res, { user }, 200, PRIVATE) : json(res, { error: 'Not signed in' }, 401, PRIVATE);
  },
  // The signed-in user's own profile (lib/profile.js): name, bio, photo.
  'GET /api/profile': (req, res) => json(res, profile.get(req), 200, PRIVATE),
  'POST /api/profile': async (req, res) => json(res, profile.save(req, await readBody(req)), 200, PRIVATE),

  // Owner moderation (the Manage card, public/manage.js): the owner sees the app's
  // accounts and what they wrote, blocks an account (its sessions end, it cannot
  // sign in) and hides a row. Owner only, never an app user's route.
  'GET /api/owner/accounts': ownerOnly((req, res) => json(res, auth.accounts(), 200, PRIVATE)),
  'POST /api/owner/accounts/block': ownerOnly(async (req, res) => {
    const { id, blocked } = (await readBody(req)) || {};
    const result = auth.setBlocked(String(id || ''), blocked === true); audit(blocked ? 'account suspended' : 'account reinstated', String(id || '')); json(res, result, 200, PRIVATE);
  }),
  // No public posts or shared message feed.
  // mobile-only: end
};

/** Only the app's owner, as VibeKit confirmed them; anyone else gets a 403. */
function ownerOnly(handler) {
  return (req, res) => {
    if (!owner.isOwner(req) || !owner.sameOrigin(req)) return json(res, { error: 'Only the owner can see this' }, 403);
    return handler(req, res);
  };
}

function json(res, data, status = 200, headers = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

// Big enough for a phone photo sent as base64 JSON (a 5 MB photo is ~7 MB
// encoded); still a cap, so one bad request can't exhaust memory. Shrink
// photos in the browser before upload (public/shrink-photo.js) rather than
// raising this.
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** Parse a JSON request body: `const data = await readBody(req)`. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let tooLarge = false;
    // Decode as a stream: per-chunk decoding splits a multi-byte character
    // (any non-English text) that straddles two chunks into garbage.
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (tooLarge) return;
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        // Reject with a status instead of destroying the socket: a dropped
        // connection reaches the person as a vague "could not post", a 413
        // lets the page say the file is too big.
        tooLarge = true;
        raw = '';
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(Object.assign(new Error('Invalid JSON body'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function sendFile(res, file, data) {
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(data);
}

/**
 * Decode a URL path, or null when the client sent broken percent-encoding.
 *
 * decodeURIComponent THROWS on a malformed escape ('/%E0%A4%A'), and any
 * crawler or fuzzer sends those eventually. Unhandled, it took the whole app
 * down: one bad URL, process exits, the user's site is dead until something
 * restarts it. A truncated escape is a bad request, not a server fault, so it
 * gets a 400 and the server stays up.
 */
function safeDecode(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

function serveStatic(req, res, pathname) {
  const decoded = pathname === '/' ? 'index.html' : safeDecode(pathname);
  if (decoded === null) return json(res, { error: 'Bad request' }, 400);
  const rel = decoded.replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  // Keep resolved paths inside public/ so `..` can't escape the web root.
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return json(res, { error: 'Not found' }, 404);

  fs.readFile(file, (err, data) => {
    if (!err) return sendFile(res, file, data);
    // Extensionless miss = a client-side route; hand back the entry page.
    if (path.extname(rel)) return json(res, { error: 'Not found' }, 404);
    const entry = path.join(PUBLIC, 'index.html');
    fs.readFile(entry, (e, html) => (e ? json(res, { error: 'Not found' }, 404) : sendFile(res, entry, html)));
  });
}

// A look (the agent's read-only view as the owner, lib/owner.js) never writes: every
// request that is not a GET or HEAD is refused, and store.write throws inside the rest,
// so even a page that saves something as it loads changes nothing. Data kept outside
// lib/store.js (another database, an outside API, a file written directly) is yours to
// guard: check owner.isLook(req) before writing to it.
http.createServer((req, res) => {
  if (owner.isLook(req)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, { error: 'Look only: this request was refused while the agent is looking as the owner' }, 403);
    return store.runReadOnly(() => handle(req, res));
  }
  return handle(req, res);
}).listen(PORT, () => console.log(`Listening on port ${PORT}`));

async function handle(req, res) {
  // EVERY path is inside the try, including static files. It used to early-
  // return into serveStatic before the boundary, so anything that threw there
  // was an uncaught exception and killed the process instead of failing one
  // request.
  let pathname = req.url || '/';
  try {
    ({ pathname } = new URL(req.url, `http://${req.headers.host || 'localhost'}`));
    const handler = routes[`${req.method} ${pathname}`];
    if (handler) await handler(req, res);
    else serveStatic(req, res, pathname);
  } catch (err) {
    console.error(`${req.method} ${pathname} failed:`, err.message);
    if (res.headersSent) return;
    if (err.status === 413) json(res, { error: 'Too large: the limit is 10 MB. Try a smaller photo.' }, 413);
    // A thrown error with a status (bad JSON, a failed owner sign-in) is meant
    // for the person; anything else stays a plain "Server error".
    else if (err.status) json(res, { error: err.message }, err.status);
    else json(res, { error: 'Server error' }, 500);
  }
}
