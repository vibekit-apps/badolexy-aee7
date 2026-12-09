// team, the page side: roles, a calm "waiting for approval" card, and the owner's
// list of people.
// (Server side, the two settings and how a route checks a role: features/team/server.js.)
//
// With the flag on:
//   - a person who waits for approval sees one card that says so (no error);
//   - the owner, and anyone the owner made a manager, sees a Team card on the You
//     screen: search, a role chip on every row, the people who wait first. A tap on
//     a row (or a press and hold) opens its actions; Invite makes a link that
//     carries a role.
// To put either somewhere else:
//
//   <div data-vk="team"></div>         the Team card
//   <div data-vk="team-wait"></div>    the waiting card
//
// To show a part of the page to some roles only (hidden from everyone else, and
// from a person who still waits):
//
//   <section data-vk-role="staff">...</section>     staff
//   <section data-vk-role="staff coach">...</section>   either
//   <section data-vk-role="*">...</section>         anyone let in
//
// From the app's own code:
//
//   vkTeam.me()             { role, pending, manager, roles } straight away, or null when signed out
//   vkTeam.is('staff')      true when this person is let in and has one of the roles named (none named: let in)
//   vkTeam.refresh()        ask again; Promise of the same as me()
//   vkTeam.join(code)       use an invite code; Promise of the same as me()
//   vkTeam.open()           the owner's invite sheet
//   vkTeam.mount(element)   draw the Team card in an element
//   document.addEventListener('vk-team', (e) => e.detail.me)   after each change
//
// Hiding a part of the page is for looks only. What a person may read or change is
// decided on the server: team.need(req, 'staff') in the route.
;(() => {
  'use strict';
  try {
    // kit: begin (these lines open every features/*/client.js; check:features holds them equal)
    const kit = window.vkKit || (window.vkKit = (() => {
      /** A new element with a class and a text. Text only, never HTML. */
      const el = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      };
      /** Add a <style> once. A feature's CSS lives in its client.js, not in the app's stylesheet. */
      const css = (id, text) => {
        if (document.getElementById(id)) return;
        const style = el('style', '', text);
        style.id = id;
        (document.head || document.documentElement).appendChild(style);
      };
      /** Run once the page's elements exist. An error in one feature stops only that one. */
      const ready = (fn) => {
        const run = () => { try { fn(); } catch (err) { console.error('[vk-features]', err); } };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else setTimeout(run, 0);
      };
      /** The signed-in person's session token, wherever this app keeps it, or null. */
      const token = () => {
        try {
          if (window.vkSignIn && window.vkSignIn.token()) return window.vkSignIn.token();
          if (typeof getToken === 'function') return getToken() || null;
        } catch { /* no token */ }
        return null;
      };
      /** Call this app's API as the signed-in person. Resolves to the JSON; rejects with an Error that has .status and a message fit to show. */
      const send = async (method, path, body, headers) => {
        const started = Date.now();
        const bearer = token();
        for (;;) {
          const h = Object.assign({}, headers);
          if (body !== undefined) h['Content-Type'] = 'application/json';
          if (bearer) h.Authorization = `Bearer ${bearer}`;
          let res;
          try {
            res = await fetch(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
          } catch {
            throw new Error('No connection. Check it and try again.');
          }
          const data = await res.json().catch(() => null);
          // The app is waking up: the platform says so, and the call is tried again for up to a minute.
          if (res.status === 503 && data && data.placeholder === 'waking' && Date.now() - started < 60000) {
            await new Promise((r) => setTimeout(r, (Number(data.retryAfter) || 5) * 1000));
            continue;
          }
          if (res.ok) return data;
          throw Object.assign(new Error((data && data.error) || 'Something went wrong. Try again.'), { status: res.status });
        }
      };
      /** Promise<boolean>: is this the app's owner? Asked once per page. */
      let asked = null;
      const owner = () => asked || (asked = send('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false));
      /** One short message: the page's own toast() when it has one, else a small one of ours. */
      let note = null;
      let noteTimer = 0;
      const say = (message, isError) => {
        try { if (typeof toast === 'function') { toast(String(message), !!isError); return; } } catch { /* the page's toast failed: use ours */ }
        css('vk-say-css', '.vk-say{position:fixed;inset-inline:0;inset-block-end:1.25rem;z-index:60;inline-size:fit-content;max-inline-size:calc(100% - 2.5rem);margin-inline:auto;padding:.625rem 1.125rem;border-radius:999px;background:var(--fg,#111);color:var(--bg,#fff);font-size:.875rem;font-weight:600;text-align:center}.vk-say.vk-bad{background:var(--danger,#c62828);color:var(--on-accent,#fff)}');
        if (!note) {
          note = el('div');
          note.setAttribute('role', 'status');
          note.setAttribute('aria-live', 'polite');
          document.body.appendChild(note);
        }
        note.className = isError ? 'vk-say vk-bad' : 'vk-say';
        note.textContent = String(message);
        note.hidden = false;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => { note.hidden = true; }, 3500);
      };
      /** Tell the page every feature is in place: one 'vk-features-ready' on document, after the default UI is drawn. */
      let fired = false;
      const done = () => {
        if (fired) return;
        fired = true;
        ready(() => setTimeout(() => { window.vkFeaturesReady = true; document.dispatchEvent(new Event('vk-features-ready')); }, 0));
      };
      return { el, css, ready, token, send, owner, say, done };
    })());
    // kit: end

    const CSS = '[data-vk-role][hidden]{display:none!important}.vk-team-head{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-block-size:2.75rem}.vk-team-head h2,.vk-team-head .btn{margin:0}.vk-team input[type=search]{margin-block-start:.75rem}.vk-team-rows{margin-inline:-1.25rem;margin-block-start:.5rem}.vk-team-rows:empty{display:none}.vk-team-rows>p{margin-inline:1.25rem}.vk-team-rows>.btn{margin-inline:1.25rem}.vk-team-who{display:flex;flex:1;align-items:center;gap:.875rem;min-inline-size:0;min-block-size:2.75rem;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}.vk-team-who .row-title,.vk-team-who .row-sub{display:block}.vk-team-who .row-sub{overflow-wrap:anywhere}.vk-team-tags{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.25rem}.vk-team-who .vk-team-tags{flex:none;max-inline-size:40%}.vk-team-role,.vk-team-pick button{text-transform:capitalize}.vk-team-pick{flex-wrap:wrap;margin-block:1rem 0;border-radius:1.5rem}dialog.vk-sheet .vk-team-tags{justify-content:flex-start;margin-block-start:.625rem}.vk-team-check{display:flex;align-items:center;gap:.625rem;min-block-size:2.75rem;margin-block:.75rem 0;font-weight:600}.vk-team-hint{margin-block-start:.5rem;font-size:var(--text-xs,.75rem);color:var(--mute,#777)}.vk-team-status{min-block-size:1.25rem;margin-block-start:.75rem;font-size:var(--text-sm,.875rem);color:var(--mute,#777);overflow-wrap:anywhere}dialog.vk-sheet{position:fixed;inset-block:auto 0;inset-inline:0;box-sizing:border-box;inline-size:100%;max-inline-size:32rem;max-block-size:85vh;max-block-size:85dvh;margin-block:0;margin-inline:auto;overflow-y:auto;overscroll-behavior:contain;padding:0;border:1px solid var(--border,#ddd);border-block-end:0;border-start-start-radius:var(--radius,20px);border-start-end-radius:var(--radius,20px);border-end-start-radius:0;border-end-end-radius:0;background:var(--card,#fff);color:var(--fg,#111)}.vk-sheet-in{padding:1.25rem;padding-block-end:calc(1.25rem + env(safe-area-inset-bottom))}dialog.vk-sheet::backdrop{background:rgba(0,0,0,.55)}dialog.vk-sheet h2{font-size:var(--text-lg,1.25rem);font-weight:800;margin-block-end:.25rem}';
    const INVITE = /^[A-Za-z0-9_-]{12}$/; // an invite code
    const KEY = 'vk-team-invite';         // where a code waits until its person has signed in
    const SHOW = 50;                      // rows drawn at once; search finds the rest

    let me = null;        // this person's { role, pending, manager, roles } as last read, or null
    let isOwner = false;  // the app's owner is looking
    let list = null;      // what the owner or a manager sees: { accounts, roles, approval, owner }
    let listError = '';
    let loading = false;
    let loads = 0;        // counts the reads of the list, so a late one is dropped
    let asks = 0;         // the same for the reads of `me`
    let query = '';
    let invites = [];     // the owner's invites that still work
    let draft = { role: '', approve: false }; // the invite being made
    let status = '';      // one line at the foot of the open sheet
    let sheet = null;     // the open sheet: { dialog, draw }
    let card = null;      // the Team card and its parts
    let home = null;      // where the app asked for it (mount)
    let wait = null;      // the waiting card
    let up = false;       // the page's elements exist

    const btn = (cls, text, onTap) => {
      const b = kit.el('button', cls, text);
      b.type = 'button';
      b.addEventListener('click', () => onTap(b));
      return b;
    };
    const when = (iso) => {
      const day = new Date(iso);
      return Number.isNaN(day.getTime()) ? '' : day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    };

    // ---- who this person is ----
    const who = () => kit.token() || ''; // '' when nobody is signed in
    let shown = who();                   // whose `me` this is
    const letIn = () => Boolean(me && !me.pending);
    const is = (...roles) => letIn() && (!roles.length || roles.includes(me.role));
    /** May this person run the list: the owner, or a manager who is let in. */
    const runs = () => isOwner || Boolean(me && me.manager && !me.pending);

    const keep = (next) => {
      me = next && typeof next === 'object' ? next : null;
      paint();
      document.dispatchEvent(new CustomEvent('vk-team', { detail: { me } }));
      return me;
    };
    /** Drop what is shown for whoever was here, at once: the list has emails in it. The owner's is read again. */
    const drop = () => {
      shown = who();
      asks += 1;
      loads += 1;
      loading = false;
      list = null;
      listError = '';
      invites = [];
      closeSheet();
      keep(null);
    };
    /** Read this person's role again. Resolves to me(): null when nobody is signed in. */
    const refresh = () => {
      if (who() !== shown) drop();
      const as = shown;
      const n = ++asks;
      if (!as) return Promise.resolve(keep(null));
      return kit.send('GET', '/api/team/me').then(
        (next) => (n === asks && as === who() ? keep(next) : me),
        (err) => (n === asks && as === who() && err.status === 401 ? keep(null) : me), // any other error keeps what is shown
      );
    };

    // ---- an invite ----
    let invite = '';
    const hold = (code) => {
      invite = code;
      try { if (code) localStorage.setItem(KEY, code); else localStorage.removeItem(KEY); } catch { /* no storage: it lasts for this visit */ }
    };
    try {
      const url = new URL(location.href);
      const given = url.searchParams.get('invite');
      if (given === null) {
        const held = localStorage.getItem(KEY) || '';
        if (INVITE.test(held)) invite = held;
      } else {
        // The code leaves the address bar at once, so a shared screenshot or a bookmark never carries it.
        if (INVITE.test(given)) hold(given);
        url.searchParams.delete('invite');
        history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch { /* no address or no storage to read */ }
    /** Use an invite code as the signed-in person. Rejects when the code no longer works. */
    const join = async (code) => {
      await kit.send('POST', '/api/team/join', { invite: String(code || '').trim() });
      return refresh();
    };
    let joining = false;
    /** The invite this page was opened with, used once its person has signed in. */
    const redeem = () => {
      if (!invite || joining || !who()) return;
      joining = true;
      join(invite).then(
        () => { hold(''); kit.say(me && me.pending ? 'Invite used. You are waiting for approval.' : 'Invite accepted'); },
        (err) => { if (err.status === 404) { hold(''); kit.say(err.message, true); } }, // any other error: it is tried again next time
      ).then(() => { joining = false; });
    };

    // ---- what everyone sees ----
    const paintRoles = () => {
      for (const node of document.querySelectorAll('[data-vk-role]')) {
        const want = String(node.dataset.vkRole || '').split(/[\s,]+/).filter(Boolean);
        node.hidden = !(want.includes('*') ? letIn() : is(...want));
      }
    };
    const paintWait = () => {
      if (!(me && me.pending)) {
        if (wait) wait.remove();
        wait = null;
        return;
      }
      if (wait && wait.isConnected) return;
      wait = kit.el('section', 'card vk-team-wait');
      wait.setAttribute('role', 'status');
      const again = btn('btn secondary', 'Check again', () => {
        again.disabled = true;
        refresh().then(() => {
          again.disabled = false;
          if (me && me.pending) kit.say('Still waiting. Check back a little later.');
        });
      });
      wait.append(kit.el('h2', '', 'Waiting for approval'), kit.el('p', '', 'Your account is ready. You can come in as soon as you are approved.'), again);
      const spot = document.querySelector('[data-vk="team-wait"]');
      const main = document.querySelector('main');
      if (spot) spot.replaceChildren(wait); else (main || document.body).prepend(wait);
    };

    // ---- the list, for the owner or a manager ----
    const tidy = (data) => ({
      accounts: (data && Array.isArray(data.accounts) ? data.accounts : []).filter((a) => a && typeof a === 'object' && typeof a.id === 'string'),
      roles: (data && Array.isArray(data.roles) ? data.roles : []).filter((r) => typeof r === 'string'),
      approval: Boolean(data && data.approval),
      owner: Boolean(data && data.owner),
    });
    const load = () => {
      const n = ++loads;
      loading = true;
      listError = '';
      return kit.send('GET', '/api/team/accounts').then(
        (data) => { if (n === loads) list = tidy(data); },
        (err) => {
          if (n !== loads) return;
          list = null;
          listError = err.message;
          // Refused: this person does not run the list (any more). The card goes.
          if (err.status === 401 || err.status === 403) {
            isOwner = false;
            if (who()) refresh();
          }
        },
      ).then(() => {
        if (n !== loads) return;
        loading = false;
        paintCard();
        if (sheet) sheet.draw();
      });
    };
    /** May the person looking change this account: a manager never changes a manager. */
    const may = (a) => Boolean(list && (list.owner || !a.manager));
    /** Change one account, then show what the server saved. */
    const change = async (id, body) => {
      const from = list;
      let failed = '';
      try {
        const data = await kit.send('POST', '/api/team/account', { id, ...body });
        if (list !== from) return;
        const at = list.accounts.findIndex((a) => a.id === id);
        if (at >= 0 && data && data.account) list.accounts[at] = { ...list.accounts[at], ...data.account };
      } catch (err) {
        if (list !== from) return;
        failed = err.message;
      }
      status = failed;
      if (failed && !sheet) kit.say(failed, true);
      drawRows();
      if (sheet) sheet.draw();
    };

    const tagsOf = (a) => {
      const tags = kit.el('span', 'vk-team-tags');
      if (a.blocked) tags.append(kit.el('span', 'badge danger', 'Blocked'));
      if (a.pending) tags.append(kit.el('span', 'badge accent', 'Waiting'));
      if (a.manager) tags.append(kit.el('span', 'badge ok', 'Manager'));
      tags.append(kit.el('span', 'badge vk-team-role', a.role));
      return tags;
    };
    const nameOf = (a) => a.name || a.email || 'Account';
    const rowOf = (a, i) => {
      const face = kit.el('span', 'avatar', nameOf(a).slice(0, 1));
      face.setAttribute('aria-hidden', 'true');
      const main = kit.el('span', 'row-main');
      main.append(kit.el('span', 'row-title', nameOf(a)), kit.el('span', 'row-sub', a.name ? a.email : `Joined ${when(a.createdAt)}`));
      // The whole row is one button: a tap, or a press and hold, opens its actions.
      const person = btn('vk-team-who', '', () => openPerson(a.id));
      person.addEventListener('contextmenu', (event) => { event.preventDefault(); openPerson(a.id); });
      person.append(face, main, tagsOf(a));
      const line = kit.el('div', 'row');
      line.style.setProperty('--i', String(Math.min(i, 8)));
      line.append(person);
      if (a.pending && may(a)) line.append(btn('btn quiet', 'Approve', (b) => { b.disabled = true; change(a.id, { approved: true }); }));
      return line;
    };
    function drawRows() {
      if (!card) return;
      const all = list ? list.accounts : [];
      const waiting = all.filter((a) => a.pending).length;
      card.invite.hidden = !(list && list.owner);
      card.find.hidden = !all.length;
      card.sum.textContent = !list ? '' : [all.length === 1 ? '1 person' : `${all.length} people`, waiting ? `${waiting} waiting` : ''].filter(Boolean).join(' · ');
      if (!list) {
        card.rows.replaceChildren(...(listError ? [kit.el('p', 'error', listError), btn('btn secondary', 'Try again', () => { load(); drawRows(); })] : [kit.el('p', 'loading', 'Loading people')]));
        return;
      }
      const q = query.trim().toLowerCase();
      const found = q ? all.filter((a) => `${a.name || ''} ${a.email || ''} ${a.role}`.toLowerCase().includes(q)) : all;
      const rows = found.slice(0, SHOW).map(rowOf);
      if (!found.length) rows.push(kit.el('p', '', q ? 'Nobody matches that.' : 'Nobody has signed up yet.'));
      if (found.length > SHOW) rows.push(kit.el('p', 'vk-team-hint', `Showing ${SHOW} of ${found.length}. Search to find the others.`));
      card.rows.replaceChildren(...rows);
    }
    /** Where the Team card goes: where the app asked, a data-vk="team" spot, or right above the starter's Manage card. */
    const place = () => {
      if (home && home.isConnected) return home;
      const spot = document.querySelector('[data-vk="team"]');
      if (spot) return spot;
      const manage = document.getElementById('manage');
      const into = manage ? manage.parentNode : document.querySelector('main');
      if (!into) return null;
      const made = kit.el('div');
      made.dataset.vk = 'team';
      if (manage) manage.before(made); else into.append(made);
      return made;
    };
    function paintCard() {
      if (!runs()) {
        if (card) card.box.remove();
        card = null;
        list = null;
        listError = '';
        return;
      }
      if (!card || !card.box.isConnected) {
        const spot = place();
        if (!spot) return;
        const box = kit.el('article', 'card vk-team');
        const head = kit.el('div', 'vk-team-head');
        const invite = btn('btn quiet', 'Invite', () => { open(); });
        head.append(kit.el('h2', '', 'Team'), invite);
        const find = kit.el('input');
        find.type = 'search';
        find.placeholder = 'Search by name or email';
        find.setAttribute('aria-label', 'Search people');
        find.autocomplete = 'off';
        find.value = query;
        find.addEventListener('input', () => { query = find.value; drawRows(); });
        card = { box, invite, find, sum: kit.el('p', '', ''), rows: kit.el('div', 'vk-team-rows') };
        box.append(head, card.sum, find, card.rows);
        spot.replaceChildren(box);
      }
      if (!list && !loading && !listError) load();
      drawRows();
    }
    const mount = (element) => {
      home = element || null;
      if (card) card.box.remove();
      card = null;
      if (up) paintCard();
    };
    function paint() {
      if (!up) return;
      paintRoles();
      paintWait();
      paintCard();
    }

    // ---- the sheets: one person's actions, and the owner's invites ----
    function closeSheet() {
      if (!sheet) return;
      const gone = sheet.dialog;
      sheet = null;
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove();
    }
    /** Open a sheet from the bottom edge. `draw(inner)` fills it, now and after each change. */
    const openSheet = (draw) => {
      closeSheet();
      kit.css('vk-team-css', CSS);
      status = '';
      const dialog = kit.el('dialog', 'vk-sheet');
      dialog.setAttribute('aria-labelledby', 'vk-team-title');
      const inner = kit.el('div', 'vk-sheet-in');
      const made = { dialog, draw: () => draw(inner) };
      dialog.addEventListener('close', () => { if (sheet === made) closeSheet(); });           // Esc
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeSheet(); }); // a tap outside it
      dialog.append(inner);
      document.body.append(dialog);
      sheet = made;
      made.draw();
      if (sheet !== made) return null; // nothing to show: it closed itself
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
      return dialog;
    };
    const titleOf = (text) => {
      const title = kit.el('h2', '', text);
      title.id = 'vk-team-title';
      return title;
    };
    const foot = () => {
      const note = kit.el('p', 'vk-team-status', status);
      note.setAttribute('role', 'status');
      const actions = kit.el('div', 'sheet-actions');
      actions.append(btn('btn secondary', 'Close', closeSheet));
      return [note, actions];
    };
    /** The roles as one row of choices, the chosen one lit. */
    const pick = (roles, chosen, onPick) => {
      const row = kit.el('div', 'segmented vk-team-pick');
      row.setAttribute('role', 'tablist');
      row.setAttribute('aria-label', 'Role');
      for (const role of roles) {
        const one = btn('', role, () => onPick(role));
        one.setAttribute('role', 'tab');
        one.setAttribute('aria-selected', String(role === chosen));
        row.append(one);
      }
      return row;
    };

    function openPerson(id) {
      return openSheet((inner) => {
        const a = list && list.accounts.find((x) => x.id === id);
        if (!a) { closeSheet(); return; }
        const send = (body) => (b) => { b.disabled = true; change(id, body); };
        const parts = [titleOf(nameOf(a)), kit.el('p', '', a.name ? a.email : `Joined ${when(a.createdAt)}`), tagsOf(a)];
        if (!may(a)) {
          parts.push(kit.el('p', 'vk-team-hint', 'Only the owner can change a manager.'));
        } else {
          parts.push(pick(list.roles, a.role, (role) => { if (role !== a.role) change(id, { role }); }));
          if (a.pending) parts.push(btn('btn block', 'Approve', send({ approved: true })));
          if (list.owner) {
            parts.push(
              btn(a.blocked ? 'btn secondary block' : 'btn danger block', a.blocked ? 'Unblock' : 'Block', send({ blocked: !a.blocked })),
              kit.el('p', 'vk-team-hint', a.blocked ? 'This account cannot sign in until you unblock it.' : 'A blocked account is signed out now and cannot sign in again until you unblock it.'),
              btn('btn secondary block', a.manager ? 'Remove as manager' : 'Make a manager', send({ manager: !a.manager })),
              kit.el('p', 'vk-team-hint', 'A manager can approve and set roles. Only you can block an account or change a manager.'),
            );
          }
        }
        inner.replaceChildren(...parts, ...foot());
      });
    }

    const linkOf = (code) => `${location.origin}${location.pathname}?invite=${code}`;
    const canShare = () => typeof navigator.share === 'function';
    /** Hand a link on: the phone's share sheet, else the clipboard, else shown to copy by hand. */
    const pass = async (code) => {
      const url = linkOf(code);
      try {
        if (canShare()) {
          await navigator.share({ url });
        } else {
          await navigator.clipboard.writeText(url);
          kit.say('Link copied');
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return; // they closed the share sheet
        status = url;
        if (sheet) sheet.draw();
      }
    };
    /** One call about the invites; the open sheet shows what came of it. */
    const inviteCall = async (path, body, then) => {
      const at = sheet;
      let said = '';
      try {
        said = then(await kit.send(body ? 'POST' : 'GET', path, body)) || '';
      } catch (err) {
        said = err.message;
      }
      if (sheet !== at || !at) return;
      status = said;
      at.draw();
    };
    const drawInvites = (inner) => {
      if (!(list && list.owner)) { closeSheet(); return; }
      const parts = [
        titleOf('Invite people'),
        kit.el('p', '', 'Make a link and send it. Whoever opens it and signs in gets the role you pick.'),
        pick(list.roles, draft.role, (role) => { draft.role = role; sheet.draw(); }),
      ];
      if (list.approval) {
        const box = kit.el('input');
        box.type = 'checkbox';
        box.checked = draft.approve;
        box.addEventListener('change', () => { draft.approve = box.checked; });
        const label = kit.el('label', 'vk-team-check');
        label.append(box, kit.el('span', '', 'Let them in without approval'));
        parts.push(label);
      }
      parts.push(btn('btn block', 'Make a link', (b) => {
        b.disabled = true;
        inviteCall('/api/team/invites', { role: draft.role, approve: draft.approve }, (data) => {
          if (data && data.invite) invites = [data.invite, ...invites];
          return 'Your link is ready below.';
        });
      }));
      if (invites.length) {
        const rows = kit.el('div', 'vk-team-rows');
        for (const made of invites) {
          const main = kit.el('div', 'row-main');
          const used = made.used === 1 ? 'Used once' : made.used ? `Used ${made.used} times` : 'Not used yet';
          main.append(kit.el('div', 'row-title vk-team-role', made.role), kit.el('div', 'row-sub', [made.approve ? 'No approval needed' : '', used, when(made.at)].filter(Boolean).join(' · ')));
          const line = kit.el('div', 'row');
          line.append(
            main,
            btn('btn quiet', canShare() ? 'Share' : 'Copy', () => { pass(made.code); }),
            btn('btn secondary', 'Remove', (b) => {
              b.disabled = true;
              inviteCall('/api/team/invites/remove', { code: made.code }, () => { invites = invites.filter((x) => x.code !== made.code); });
            }),
          );
          rows.append(line);
        }
        parts.push(rows);
      }
      inner.replaceChildren(...parts, ...foot());
    };
    /** The owner's invite sheet. Null for anyone else. */
    const open = () => {
      if (!(list && list.owner)) return null;
      if (!list.roles.includes(draft.role)) draft = { role: list.roles[0] || '', approve: false };
      const dialog = openSheet(drawInvites);
      inviteCall('/api/team/invites', undefined, (data) => { invites = Array.isArray(data && data.invites) ? data.invites : []; });
      return dialog;
    };

    window.vkTeam = { me: () => me, is, refresh, join, open, mount, close: closeSheet };

    // A sign-in or sign-out changes who this is. On 'vk-reset' (the mobile starter's
    // "the session just ended") the list goes at once and is read again: it has emails in it.
    for (const name of ['vk-session', 'vk-sign-in']) document.addEventListener(name, () => { refresh().then(redeem); });
    document.addEventListener('vk-reset', () => { drop(); refresh(); });
    kit.ready(() => {
      up = true;
      kit.css('vk-team-css', CSS);
      if (invite && !who()) kit.say('Sign in to use your invite');
      kit.owner().then((yes) => { isOwner = yes; paint(); });
      refresh().then(redeem);
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] team:', err);
  }
})();
