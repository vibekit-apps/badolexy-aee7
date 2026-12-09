// The You tab: sign in or create an account (optional), or the owner's state.
// Talks to /api/auth/* (lib/auth.js); the token lives in localStorage via api().
// No accounts in the app? Delete this file, its <script> tag, and #screen-you.
//
// Other scripts read `session` ({ user, owner }) and listen for the
// 'vk-session' event on document, fired whenever it changes. When a session ends
// (api() fires 'vk-expired', another tab changes the token, or a sign-in here saves a
// new one) this file fires 'vk-reset' at once, before it knows who is signed in now:
// screens must drop anything private they show.
// token: the credential this answer was read with; epoch: counts every ended session, so a
// slow answer or click that began under an earlier one can tell it is stale.
const session = { user: null, owner: false, epoch: 0 };
let sessionLoad = 0;
let attempt = 0; // counts sign-in / sign-up submits

function announce() { document.dispatchEvent(new Event('vk-session')); }

async function loadSession() {
  const mine = ++sessionLoad;
  const token = getToken(); // the credential every read below is made with
  let user = null;
  let owner = false;
  if (token) {
    try { user = (await api('GET', '/api/auth/me')).user; } catch { /* api() already dropped a dead token */ }
  }
  if (!user && mine === sessionLoad) {
    try { owner = !!(await api('GET', '/api/owner/me')).owner; } catch { /* offline: stay signed out */ }
  }
  if (mine !== sessionLoad) return; // a newer check is running; its answer wins
  if (getToken() !== token) return resetSession(); // the token moved while we asked: this answer is about someone else
  session.user = user;
  session.owner = owner;
  renderAccount();
  announce();
}

// The session ended, here or in another tab (the token is shared through localStorage):
// forget the old person at once, then find out who is signed in now.
function resetSession() {
  session.epoch++;
  session.user = null;
  session.owner = false;
  const box = document.getElementById('account');
  if (box) {
    const l = document.createElement('div');
    l.className = 'loading';
    l.textContent = 'Loading…';
    box.replaceChildren(l);
  }
  document.dispatchEvent(new Event('vk-reset')); // screens drop what they show for the old person
  loadSession();
}
document.addEventListener('vk-expired', resetSession); // fired by api() when the server ends the session
window.addEventListener('storage', (e) => {
  if (e.key !== null && e.key !== TOKEN_KEY) return;
  adoptToken(); // another tab signed in or out: from now on this page acts as that session
  resetSession();
});

function initials(name) { return (name || '?').trim().slice(0, 1) || '?'; }

function renderAccount() {
  const box = document.getElementById('account');
  if (!box) return;
  box.replaceChildren();
  if (session.user) return renderUser(box);
  if (session.owner) return renderOwner(box);
  renderForm(box, 'login');
}

function renderUser(box) {
  const row = document.createElement('div');
  row.className = 'row';
  const av = document.createElement('span');
  av.className = 'avatar';
  av.textContent = initials(session.user.name || session.user.email);
  const main = document.createElement('div');
  main.className = 'row-main';
  const t = document.createElement('div');
  t.className = 'row-title';
  t.textContent = session.user.name || session.user.email;
  const s = document.createElement('div');
  s.className = 'row-sub';
  s.textContent = session.user.email;
  main.append(t, s);
  row.append(av, main);
  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'btn secondary';
  out.textContent = 'Sign out';
  out.addEventListener('click', async () => {
    const epoch = session.epoch;
    const token = getToken();
    out.disabled = true;
    try { await api('POST', '/api/auth/logout'); } catch { /* the token is dropped either way */ }
    if (token) dropToken(token); // never a newer sign-in's token, here or in storage
    if (epoch === session.epoch) resetSession(); // else the session already ended and the screen was reset
  });
  box.append(row, out);
}

function renderOwner(box) {
  const row = document.createElement('div');
  row.className = 'row';
  const main = document.createElement('div');
  main.className = 'row-main';
  const t = document.createElement('div');
  t.className = 'row-title';
  t.textContent = 'You own this app';
  main.appendChild(t);
  const badge = document.createElement('span');
  badge.className = 'badge accent';
  badge.textContent = 'Owner';
  row.append(main, badge);
  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'btn secondary';
  out.textContent = 'Sign out';
  out.addEventListener('click', async () => {
    const epoch = session.epoch;
    try { await api('POST', '/api/owner/signout'); } catch (e) { return epoch === session.epoch ? toast(e.message, true) : undefined; }
    if (epoch === session.epoch) resetSession();
  });
  box.append(row, out);
}

function renderForm(box, mode) {
  const seg = document.createElement('div');
  seg.className = 'segmented';
  seg.setAttribute('role', 'tablist');
  [['login', 'Sign in'], ['signup', 'Create account']].forEach(([m, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(m === mode));
    b.textContent = label;
    b.addEventListener('click', () => { box.replaceChildren(); renderForm(box, m); });
    seg.appendChild(b);
  });

  const form = document.createElement('form');
  form.noValidate = true;
  const fields = [];
  if (mode === 'signup') fields.push(field('name', 'Name (optional)', 'text', 'name'));
  fields.push(field('email', 'Email', 'email', 'email'));
  fields.push(field('password', 'Password', 'password', mode === 'signup' ? 'new-password' : 'current-password'));
  const err = document.createElement('div');
  err.className = 'error';
  err.hidden = true;
  err.setAttribute('role', 'alert');
  const go = document.createElement('button');
  go.type = 'submit';
  go.className = 'btn block';
  go.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  form.append(...fields.map((f) => f.el), err, go);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const body = {};
    fields.forEach((f) => { body[f.name] = f.input.value; });
    go.setAttribute('aria-busy', 'true');
    go.disabled = true;
    const epoch = session.epoch;
    const mine = ++attempt; // only the newest submit, in either mode, may finish
    const stored = storedToken();
    try {
      const r = await api('POST', `/api/auth/${mode}`, body);
      if (epoch !== session.epoch || mine !== attempt) return; // stale: do not install its token
      if (storedToken() !== stored) { adoptToken(); return resetSession(); } // another tab signed in first: it wins
      setToken(r.token);
      resetSession(); // the token before this one is gone: screens drop its things now, not once /me answers
    } catch (ex) {
      if (epoch !== session.epoch || mine !== attempt) return;
      err.textContent = ex.message;
      err.hidden = false;
      go.disabled = false;
      go.removeAttribute('aria-busy');
    }
  });

  box.append(seg, form);

  // The owner has no password: VibeKit confirms them. In the preview frame the browser
  // drops this app's cookies, so the link opens the app itself in a new tab.
  const own = document.createElement('a');
  own.className = 'link';
  own.href = '/api/owner/start';
  if (window.top !== window) own.target = '_blank';
  own.textContent = 'Own this app? Sign in as the owner';
  const p = document.createElement('p');
  p.className = 'row-sub';
  p.appendChild(own);
  box.appendChild(p);
}

function field(name, label, type, autocomplete) {
  const el = document.createElement('div');
  el.className = 'field';
  const l = document.createElement('label');
  const input = document.createElement('input');
  input.id = `acct-${name}`;
  input.name = name;
  input.type = type;
  input.autocomplete = autocomplete;
  if (type === 'email') input.inputMode = 'email';
  l.htmlFor = input.id;
  l.textContent = label;
  el.append(l, input);
  return { el, input, name };
}

loadSession();
