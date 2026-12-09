// Tab switching, the install prompt, the service worker, and three small helpers
// the screens share: api(), toast() and sheet(). No framework, no build step,
// no bundle to keep in sync. items.js and auth.js (the example list and the
// optional sign-in) are built on these; load order is app.js first.

// ── Tabs ───────────────────────────────────────────────────────────
const tabs = document.querySelectorAll('.tab');
const screens = document.querySelectorAll('.screen');

function show(name) {
  screens.forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
  tabs.forEach((t) => {
    const on = t.dataset.screen === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  // Each tab starts at the top, the way a native tab bar behaves.
  window.scrollTo(0, 0);
}
tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.screen)));
// Anything with data-go="<screen>" opens that tab: <button data-go="add">.
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) show(go.dataset.go);
});
// The small line over the title: today's date, in the reader's own language.
const todayEl = document.getElementById('today');
if (todayEl) todayEl.textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

// ── api() ──────────────────────────────────────────────────────────
//   const items = await api('GET', '/api/items');
//   await api('POST', '/api/items', { text: 'Milk' });
// Sends JSON, adds the signed-in user's token (kept in localStorage by auth.js),
// and throws an Error whose message is safe to show (err.status is the HTTP
// status). Show it with toast(err.message, true) or an .error box.
//
// The app's server SLEEPS when nobody has used it for a while; while it wakes,
// the platform answers 503 {"placeholder":"waking"}. That request never reached
// the app, so api() sends it again (up to a minute) for any method.
// The token this page acts under is kept in memory; localStorage only carries it
// to the next page load and to other tabs. Another tab changing the stored token
// therefore cannot change who THIS page's requests are for: auth.js adopts it
// (adoptToken) together with a reset of everything on screen.
const TOKEN_KEY = 'session';
function storedToken() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
let currentToken = storedToken();
function getToken() { return currentToken; }
function setToken(token) {
  currentToken = token || null;
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode: the session lasts until reload */ }
}
function adoptToken() { currentToken = storedToken(); }
// Drop `token` only if it is still the one in use AND the one in storage: after another
// tab signed in, a late 401 or logout for the old token must not remove the new one.
function dropToken(token) {
  if (currentToken === token) currentToken = null;
  try { if (localStorage.getItem(TOKEN_KEY) === token) localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ }
}

async function api(method, path, body) {
  const started = Date.now();
  // The session is fixed when the call starts: a retry while the app wakes must not
  // pick up a different account the person signed into meanwhile.
  const token = getToken();
  for (;;) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    } catch {
      // A write may have landed before the connection dropped, so it is not repeated.
      throw new Error('No connection. Check it and try again.');
    }
    const data = await res.json().catch(() => null);
    if (res.status === 503 && data && data.placeholder === 'waking' && Date.now() - started < 60000) {
      await new Promise((r) => setTimeout(r, (Number(data.retryAfter) || 5) * 1000));
      continue;
    }
    if (res.ok) return data;
    // This server refused the token: the session ended, so forget it and tell the screens.
    if (res.status === 401 && token && getToken() === token) { dropToken(token); document.dispatchEvent(new Event('vk-expired')); }
    throw Object.assign(new Error((data && data.error) || 'Something went wrong. Try again.'), { status: res.status });
  }
}

// ── toast() ────────────────────────────────────────────────────────
//   toast('Saved');  toast('Could not save', true);
// One short message over the tab bar; a new one replaces the old.
let toastEl = null;
let toastTimer = 0;
function toast(message, isError) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  toastEl.className = isError ? 'toast error' : 'toast';
  toastEl.textContent = message; // text, never HTML
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3500);
}

// ── sheet() ────────────────────────────────────────────────────────
//   const s = sheet({ title: 'Delete it?', body: 'This cannot be undone.',
//                     actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, onClick: remove }] });
// A panel that slides up over the page. `body` is text or a DOM node; an action
// closes the sheet unless its onClick returns false. Escape and a tap outside
// close it too. Returns { close, el }. On a sheet with its own form, build the
// node, pass it as `body` and call close() when saved.
function sheet({ title, body, actions = [] }) {
  const opener = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  const el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  if (title) {
    const h = document.createElement('h2');
    h.id = `sheet-title-${Date.now()}`;
    h.textContent = title;
    el.setAttribute('aria-labelledby', h.id);
    el.appendChild(h);
  }
  if (body instanceof Node) el.appendChild(body);
  else if (body) { const p = document.createElement('p'); p.textContent = body; el.appendChild(p); }
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    el.remove();
    if (opener && opener.focus) opener.focus();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }
  if (actions.length) {
    const row = document.createElement('div');
    row.className = 'sheet-actions';
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.danger ? 'danger' : 'secondary'}`;
      if (!a.danger && a === actions[actions.length - 1]) b.className = 'btn';
      b.textContent = a.label;
      b.addEventListener('click', async () => { if (!a.onClick || (await a.onClick()) !== false) close(); });
      row.appendChild(b);
    });
    el.appendChild(row);
  }
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop, el);
  (el.querySelector('input, select, textarea, button') || el).focus();
  return { close, el };
}

// ── Title ──────────────────────────────────────────────────────────
// Name the app after its subdomain while the heading still says the starter's
// "Your app", so a fresh build never shows that on a page the user is already
// sharing. Once the agent writes a real heading or title, this leaves it alone.
const nameEl = document.getElementById('app-name');
const sub = location.hostname.split('.')[0];
if (nameEl && nameEl.textContent.trim() === 'Your app' && sub && sub !== 'localhost' && !/^\d+$/.test(sub)) {
  const pretty = sub.replace(/-[a-z0-9]{4}$/i, '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  if (pretty) {
    nameEl.textContent = pretty;
    if (document.title === 'Your app') document.title = pretty;
  }
}

// ── Install ────────────────────────────────────────────────────────
// Two different worlds. Chrome fires beforeinstallprompt and gives us a real
// button. iOS Safari has no such event and never will, so the only honest move
// there is to tell the user where the Share button is. Both are hidden once the
// app is already installed, since display-mode:standalone means we ARE the
// installed app and offering to install it again is nonsense.
const card = document.getElementById('install-card');
const btn = document.getElementById('install-btn');
const installed = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

// Only take over Android's prompt when the replacement controls exist; if the
// card or button was removed, leave the browser's own prompt alone.
let deferred = null;
if (card && btn) window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  if (!installed) { card.hidden = false; btn.hidden = false; }
});

if (card && btn) btn.addEventListener('click', async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
  card.hidden = true;
});

// iOS has no install prompt, so there is nothing for this card to do there.
// The platform shows the iPhone its own "Add to home screen" hint above the
// page, so one surface owns that instruction; leave it to the platform.

// ── Service worker ─────────────────────────────────────────────────
// See sw.js: network always wins, the cache is an offline fallback only.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
