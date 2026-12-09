// The owner's Manage card on the You tab: the app's accounts and what they wrote,
// from /api/owner/accounts and /api/owner/items (server.js, owner only). The owner
// blocks an account (its sessions end, it cannot sign in again until unblocked) and
// hides a row (gone from every list, its author's too) or shows it again. Built on
// api(), toast() and sheet() from app.js and `session` from auth.js. Shown only to
// the owner. Posts appear only once lib/items.js shares rows (SHARED): a private
// row is never the owner's to read.
(() => {
  const card = document.getElementById('manage');
  if (!card) return;
  let loadId = 0; // bumped by every load and reset: an answer from before is stale
  let blockSheet = null; // the open Block sheet: it shows an email, so it closes on reset

  function el(tag, props = {}, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  }

  // A 403 from an owner route: ask once more who this is. When the server no longer
  // sees the owner (the owner sign-in ran out), end the session the way a refused token
  // does (vk-expired), so this card empties and the Block sheet closes. `current` is
  // asked again after that answer: a session that changed meanwhile is not ended.
  async function ownerGone(e, current) {
    if (e.status !== 403) return false;
    const me = await api('GET', '/api/owner/me').catch(() => null);
    if (!me || me.owner || !current()) return false;
    document.dispatchEvent(new Event('vk-expired'));
    return true;
  }

  const when = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  // One row: a title, a line under it, a badge when it is blocked or hidden, and its button.
  function row(title, sub, flagged, flagText, button) {
    const main = el('div', { className: 'row-main' },
      el('div', { className: 'row-title', textContent: title }),
      el('div', { className: 'row-sub', textContent: sub }));
    const kids = [main];
    if (flagged) kids.push(el('span', { className: 'badge danger', textContent: flagText }));
    kids.push(button);
    return el('div', { className: 'row' }, ...kids);
  }

  function render(accounts, posts) {
    const epoch = session.epoch;
    const mine = loadId;
    const current = () => mine === loadId && epoch === session.epoch;
    // One change at a time: a second press while the first is saving does nothing.
    let busy = false;
    async function change(path, body, done) {
      if (busy || !current()) return;
      busy = true;
      try {
        const saved = await api('POST', path, body);
        if (current()) done(saved);
      } catch (e) {
        if (current() && !(await ownerGone(e, current)) && current()) toast(e.message, true);
      } finally {
        busy = false;
      }
    }

    const accountRow = (a) => {
      const button = el('button', { type: 'button', className: 'btn secondary', textContent: a.blocked ? 'Unblock' : 'Block' });
      const replace = (saved) => r.replaceWith(accountRow(saved));
      button.addEventListener('click', () => {
        if (a.blocked) return change('/api/owner/accounts/block', { id: a.id, blocked: false }, replace);
        blockSheet = sheet({
          title: 'Block this account?',
          body: `${a.email} is signed out now and cannot sign in again until you unblock it.`,
          actions: [{ label: 'Cancel' }, { label: 'Block', danger: true, onClick: () => { change('/api/owner/accounts/block', { id: a.id, blocked: true }, replace); } }],
        });
      });
      const r = row(a.name || a.email, a.name ? a.email : `Joined ${when(a.createdAt)}`, a.blocked, 'Blocked', button);
      return r;
    };

    const postRow = (p) => {
      const button = el('button', { type: 'button', className: 'btn secondary', textContent: p.hidden ? 'Show' : 'Hide' });
      const r = row(p.text, `${p.by || 'Deleted account'} · ${when(p.createdAt)}`, p.hidden, 'Hidden', button);
      button.addEventListener('click', () => change('/api/owner/items/hide', { id: p.id, hidden: !p.hidden }, (saved) => {
        r.replaceWith(postRow({ ...saved, by: p.by }));
        toast(saved.hidden ? 'Hidden' : 'Shown again');
      }));
      return r;
    };

    // The rows run edge to edge inside the card, like a list; the second heading gets room above it.
    const section = (heading, list, make, emptyText, first) => {
      const h = el('h2', { textContent: heading });
      if (!first) h.style.marginBlockStart = '1.25rem';
      if (!list.length) return [h, el('p', { textContent: emptyText })];
      const rows = el('div', {}, ...list.map(make));
      rows.style.marginInline = '-1.25rem';
      return [h, rows];
    };
    // Recent posts lists only rows the app shares with others (SHARED in lib/items.js),
    // so an app with private rows shows Accounts alone.
    card.replaceChildren(
      ...section('Accounts', accounts, accountRow, 'No one has made an account yet.', true),
      ...(posts.length ? section('Recent posts', posts, postRow, '') : []),
    );
  }

  async function load() {
    const mine = ++loadId;
    const epoch = session.epoch;
    const current = () => mine === loadId && epoch === session.epoch;
    const show = session.owner && !session.user;
    card.hidden = !show;
    if (!show) return card.replaceChildren();
    card.replaceChildren(el('div', { className: 'loading', textContent: 'Loading…' }));
    try {
      const [accounts, posts] = await Promise.all([api('GET', '/api/owner/accounts'), api('GET', '/api/owner/items')]);
      if (current()) render(accounts, posts);
    } catch (e) {
      if (!current() || (await ownerGone(e, current))) return;
      if (current()) card.replaceChildren(el('div', { className: 'error', textContent: e.message }));
    }
  }

  document.addEventListener('vk-session', load);
  document.addEventListener('vk-reset', () => {
    loadId++;
    if (blockSheet) blockSheet.close();
    blockSheet = null;
    card.hidden = true;
    card.replaceChildren();
  });
})();
