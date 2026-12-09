// The example list on Home, and the form on the Add tab. Built on api(),
// toast() and sheet() from app.js; reads `session` from auth.js. Replace the
// copy and fields with the real app; keep the sign-in rule (the server decides
// who sees which rows, lib/items.js).
(() => {
  const state = document.getElementById('items-state');
  const list = document.getElementById('items');
  const form = document.getElementById('item-form');
  const field = document.getElementById('item-field');
  const input = document.getElementById('item-text');
  const hint = document.getElementById('item-hint');
  const addBtn = document.getElementById('item-add');
  const csvBar = document.getElementById('items-csv');
  const csvExport = document.getElementById('csv-export');
  const csvImport = document.getElementById('csv-import');
  const csvFile = document.getElementById('csv-file');
  const sample = document.getElementById('items-sample');
  const badge = document.getElementById('items-badge');
  const count = document.getElementById('items-count');
  const note = document.getElementById('items-note');
  const HINT = hint.textContent;
  let loadId = 0;
  let openSheet = null;
  let shown = [];

  // The number and line on the hero card, when the page still has one.
  function summary(n, text) {
    if (count) count.textContent = n;
    if (note) note.textContent = text;
  }

  // Signed out: the sample rows, in place of a list nobody can see yet. Once
  // the sample block is gone (turn 1 removes it), the way in instead.
  function showSignedOut() {
    csvBar.hidden = true;
    if (!sample) {
      summary('–', 'Sign in to see your list.');
      return emptyState('Sign in to see your list', 'Your items are private to your account.', button('Sign in', () => goTo('you')));
    }
    state.hidden = true;
    list.hidden = true;
    sample.hidden = false;
    if (badge) badge.hidden = false;
    summary(sample.querySelectorAll('.row').length, 'Sample items, to show how a full list looks.');
  }

  function emptyState(title, text, button) {
    state.className = 'empty';
    state.replaceChildren();
    const s = document.createElement('strong');
    s.textContent = title;
    state.append(s, text);
    if (button) state.appendChild(button);
    state.hidden = false;
    list.hidden = true;
  }

  function goTo(screen) {
    const tab = document.querySelector(`.tab[data-screen="${screen}"]`);
    if (tab) tab.click();
  }

  function button(label, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function render(rows) {
    shown = rows;
    csvBar.hidden = false;
    csvExport.hidden = !rows.length;
    summary(rows.length, rows.length === 1 ? 'item' : 'items');
    if (!rows.length) {
      return emptyState('Nothing here yet', 'Add your first item.', button('Add an item', () => goTo('add')));
    }
    state.hidden = true;
    list.hidden = false;
    list.replaceChildren(...rows.map((r, i) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.style.setProperty('--i', Math.min(i, 12)); // rows rise in one after another
      const tile = document.createElement('span');
      tile.className = 'tile';
      tile.textContent = [...r.text.trim()][0] || '•';
      const main = document.createElement('div');
      main.className = 'row-main';
      const t = document.createElement('div');
      t.className = 'row-title';
      t.textContent = r.text; // text, never HTML
      const sub = document.createElement('div');
      sub.className = 'row-sub';
      sub.textContent = new Date(r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      main.append(t, sub);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn';
      del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.setAttribute('aria-label', 'Delete');
      del.addEventListener('click', () => confirmDelete(r));
      row.append(tile, main, del);
      return row;
    }));
  }

  function confirmDelete(r) {
    openSheet = sheet({
      title: 'Delete this item?',
      body: r.text,
      actions: [
        { label: 'Cancel' },
        { label: 'Delete', danger: true, onClick: async () => {
          const epoch = session.epoch;
          try {
            await api('DELETE', `/api/items?id=${encodeURIComponent(r.id)}`);
            if (epoch === session.epoch) { toast('Deleted'); load(); }
          } catch (e) { if (epoch === session.epoch) toast(e.message, true); }
        } },
      ],
    });
  }

  async function load() {
    const mine = ++loadId;
    const epoch = session.epoch;
    if (!session.user && !session.owner) return showSignedOut();
    if (sample) sample.hidden = true;
    if (badge) badge.hidden = true;
    csvBar.hidden = true;
    // Three grey blocks where the rows are about to be.
    state.className = '';
    state.replaceChildren(...[0, 1, 2].map(() => Object.assign(document.createElement('div'), { className: 'skeleton' })));
    state.hidden = false;
    list.hidden = true;
    summary('–', 'Loading your list…');
    try {
      const rows = await api('GET', '/api/items');
      if (mine === loadId && epoch === session.epoch) render(rows);
    } catch (e) {
      if (mine !== loadId || epoch !== session.epoch) return;
      summary('–', 'Your list did not load.');
      emptyState('Could not load your list', e.message, button('Try again', load));
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    field.classList.toggle('invalid', !text);
    hint.textContent = text ? HINT : 'Write something first.';
    if (!text) return input.focus();
    if (!session.user && !session.owner) { toast('Sign in first', true); return goTo('you'); }
    const epoch = session.epoch;
    addBtn.disabled = true;
    try {
      await api('POST', '/api/items', { text });
      // If the session ended while this was in flight, the screen is already someone else's.
      if (epoch !== session.epoch) return;
      input.value = '';
      toast('Added');
      goTo('home');
      load();
    } catch (ex) {
      if (epoch === session.epoch) toast(ex.message, true);
    } finally {
      if (epoch === session.epoch) addBtn.disabled = false;
    }
  });

  // ── CSV: Export and Import on Home, in the page over GET/POST /api/items ──
  // Columns follow the rows: change COLUMNS, csvRow and textOf() when the data changes.
  const COLUMNS = ['text', 'created'];
  // The last header cell of a file we exported: only such a file gets our ' taken off again.
  const MARK = 'apostrophe-guard';
  const csvRow = (r) => [r.text, r.createdAt];
  // One cell: quoted when it holds a comma, quote or line break. A leading = + - @
  // gets a ' so a spreadsheet shows it as text, never runs it as a formula; a
  // leading ' gets one too, so importing our own file (MARK) takes off exactly what we added.
  const GUARDED = /^[=+\-@\t\r']/;
  function cell(v) {
    let s = String(v == null ? '' : v);
    if (GUARDED.test(s)) s = `'${s}`;
    return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function parseCsv(src) {
    src = src.replace(/^\uFEFF/, '');
    const sep = separator(src);
    const rows = [];
    let row = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
      } else if (c === '"' && cur === '') quoted = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && src[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += c;
    }
    if (quoted) throw new Error('unterminated quote'); // a cut-off file: import nothing
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  // , or ; (Excel in many countries uses ;): whichever appears more in the first
  // record with any text in it, counting only outside quotes. Blank records ("" or
  // ;; included) are passed over, as textOf() drops them.
  function separator(src) {
    let quoted = false;
    let filled = false;
    let commas = 0;
    let semis = 0;
    for (const c of src) {
      if (c === '"') quoted = !quoted;
      else if (!quoted && (c === '\n' || c === '\r')) {
        if (filled) break;
        commas = semis = 0;
      } else if (!quoted && c === ',') commas++;
      else if (!quoted && c === ';') semis++;
      else if (c.trim()) filled = true;
    }
    return semis > commas ? ';' : ',';
  }
  // The item texts in a file: the "text" column when there is a header, else the
  // first. Blank lines are skipped. Only our own export (its header ends in MARK)
  // gets our ' guard taken off again.
  function textOf(rows) {
    rows = rows.filter((r) => r.some((c) => c.trim()));
    const head = rows.length ? rows[0].map((h) => h.trim().toLowerCase()) : [];
    const col = head.indexOf('text');
    const ours = head.length === COLUMNS.length + 1 && [...COLUMNS, MARK].every((h, i) => head[i] === h);
    return rows.slice(col >= 0 ? 1 : 0)
      .map((r) => r[Math.max(col, 0)] || '')
      .map((t) => (ours && t[0] === "'" && GUARDED.test(t.slice(1)) ? t.slice(1) : t).trim())
      .filter(Boolean);
  }

  csvExport.addEventListener('click', () => {
    // Every record has the header's width: the MARK column stays empty in data rows.
    const csv = [[...COLUMNS, MARK], ...shown.map((r) => [...csvRow(r), ''])].map((r) => r.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}\r\n`], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'items.csv' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

  csvImport.addEventListener('click', () => csvFile.click());
  csvFile.addEventListener('change', async () => {
    const file = csvFile.files[0];
    csvFile.value = '';
    // One import at a time, claimed before the file is read.
    if (!file || csvImport.disabled) return;
    const epoch = session.epoch;
    csvImport.disabled = csvExport.disabled = true;
    let texts;
    try { texts = textOf(parseCsv(await file.text())); } catch { texts = null; }
    if (epoch !== session.epoch) return;
    if (!texts || !texts.length) {
      csvImport.disabled = csvExport.disabled = false;
      return toast(texts ? 'No rows found in that file.' : 'That file could not be read. Check it is a whole CSV file.', true);
    }
    let added = 0;
    let skipped = 0;
    try {
      // Last row first: the list shows the newest on top, so the file's order survives.
      for (const text of texts.reverse()) {
        try { await api('POST', '/api/items', { text }); added++; } catch (e) { if (e.status !== 400) throw e; skipped++; }
        if (epoch !== session.epoch) return;
      }
      toast(skipped ? `Imported ${added}, skipped ${skipped}` : `Imported ${added}`);
    } catch (e) {
      if (epoch === session.epoch) toast(added ? `Imported ${added}, then: ${e.message}` : e.message, true);
    } finally {
      if (epoch === session.epoch) { csvImport.disabled = csvExport.disabled = false; load(); }
    }
  });

  // auth.js fires this whenever the person signs in or out.
  document.addEventListener('vk-session', load);
  // The session ended (here or in another tab): drop the rows, an open confirm and any read still on its way.
  document.addEventListener('vk-reset', () => {
    loadId++;
    if (openSheet) openSheet.close();
    list.replaceChildren();
    shown = [];
    csvBar.hidden = true;
    csvImport.disabled = csvExport.disabled = false;
    input.value = '';
    addBtn.disabled = false;
    field.classList.remove('invalid');
    hint.textContent = HINT;
    showSignedOut();
  });
})();
