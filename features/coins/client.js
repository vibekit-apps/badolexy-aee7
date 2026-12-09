// coins, the page side: a wallet of in-app coins and a small shop.
// (Server side, the rules and what is saved: features/coins/server.js. What is
// sold and for how much: features/coins/catalog.js. Coins are points, not money.)
//
// With the flag on, a signed-in person sees their coins in the app bar; a tap
// opens the shop. To put that button somewhere else:
//
//   <span data-vk="coins"></span>
//
// From the app's own code:
//
//   vkCoins.balance()        the coins this person has, straight away (0 when signed out)
//   vkCoins.owns('boost')    how many of an item they have (0 = none)
//   vkCoins.wallet()         Promise of { balance, owned, daily: { amount, ready }, log }, or null when signed out
//   vkCoins.catalog()        Promise of { daily, items: [{ id, name, about, price, many }] }
//   vkCoins.daily()          collect today's gift; Promise of { added, wallet }
//   vkCoins.buy('boost')     Promise of { item, wallet }; rejects when short of coins
//   vkCoins.open()           open the shop
//   vkCoins.grant({ email, amount })   the owner only: give (or, with a minus, take) coins
//   document.addEventListener('vk-coins', (e) => e.detail.wallet)   after each change
//
// The page can never set a price or a balance: to pay someone for doing something,
// the app's server calls add() in features/coins/server.js.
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

    const CSS = 'button.vk-coins-chip{gap:.375rem;min-block-size:2.75rem;padding-inline:.75rem;font:inherit;font-size:var(--text-sm,.875rem);font-weight:700;cursor:pointer}button.vk-coins-chip[hidden]{display:none}button.vk-coins-chip::before,.vk-coins-price::before{content:"";inline-size:.75rem;block-size:.75rem;border-radius:50%;background:var(--accent-2,var(--accent,#f5b301))}dialog.vk-sheet{position:fixed;inset-block:auto 0;inset-inline:0;box-sizing:border-box;inline-size:100%;max-inline-size:32rem;max-block-size:85vh;max-block-size:85dvh;margin-block:0;margin-inline:auto;overflow-y:auto;overscroll-behavior:contain;padding:0;border:1px solid var(--border,#ddd);border-block-end:0;border-start-start-radius:var(--radius,20px);border-start-end-radius:var(--radius,20px);border-end-start-radius:0;border-end-end-radius:0;background:var(--card,#fff);color:var(--fg,#111)}.vk-sheet-in{padding:1.25rem;padding-block-end:calc(1.25rem + env(safe-area-inset-bottom))}.vk-coins-price{gap:.375rem}dialog.vk-sheet::backdrop{background:rgba(0,0,0,.55)}dialog.vk-sheet h2{font-size:var(--text-lg,1.25rem);font-weight:800;margin-block-end:.25rem}dialog.vk-sheet .list{margin-block:1rem 0}.vk-coins-status{min-block-size:1.25rem;margin-block-start:.75rem;font-size:var(--text-sm,.875rem);color:var(--danger,#c62828)}';

    let wallet = null;   // the signed-in person's wallet as last read, or null
    let shop = null;     // Promise of the catalog, asked once
    let dialog = null;   // the open shop, if any
    let inner = null;    // what is drawn inside it

    const paintChips = () => {
      for (const chip of document.querySelectorAll('button.vk-coins-chip')) {
        chip.hidden = !wallet;
        chip.textContent = wallet ? String(wallet.balance) : '';
        chip.setAttribute('aria-label', wallet ? `Coins: ${wallet.balance}` : 'Coins');
      }
    };
    const changed = () => {
      paintChips();
      if (dialog && dialog.isConnected) drawShop();
      document.dispatchEvent(new CustomEvent('vk-coins', { detail: { wallet } }));
    };
    const keep = (next) => {
      wallet = next || null;
      changed();
      return wallet;
    };

    const balance = () => (wallet ? wallet.balance : 0);
    const owns = (id) => (wallet && wallet.owned && Object.prototype.hasOwnProperty.call(wallet.owned, id) ? Number(wallet.owned[id]) || 0 : 0);
    const catalog = () => shop || (shop = kit.send('GET', '/api/coins/catalog').catch((err) => { shop = null; throw err; }));
    // Who a call is made as: the session's token ('' when nobody is signed in). Every
    // call is sent with the token of that moment, so the token at the start of a call
    // says whose wallet its answer is.
    const who = () => kit.token() || '';
    let shown = who();   // whose wallet `wallet` is
    let asks = 0;        // counts the calls, in the order they were made
    let applied = 0;     // the call whose answer `wallet` shows
    let first = null;    // the newest read of that wallet
    /**
     * Start a call. Gives back the function its answer goes through: an answer can
     * come after the person signed in or out, or after a later call's answer, and it
     * is shown only when it was asked as the person here now (otherwise it is someone
     * else's wallet) and no later call is already shown. False = not this person's.
     */
    const ask = () => {
      const as = who();
      if (as !== shown) {
        // Someone else is here now: the last person's coins go at once, before the answer.
        shown = as;
        applied = asks;
        keep(null);
      }
      const n = ++asks;
      return (next) => {
        if (as !== who()) return false;
        if (n > applied) {
          applied = n;
          keep(next);
        }
        return true;
      };
    };
    /** Read the wallet again. Resolves to it, or to null when nobody is signed in. */
    const refresh = () => {
      const use = ask();
      const mine = kit.send('GET', '/api/coins/wallet').then(
        (next) => (!use(next) ? getWallet() : first === mine ? wallet : first),
        (err) => (err.status !== 401 ? wallet : use(null) ? wallet : getWallet()), // 401: nobody is signed in; any other error keeps what is shown
      );
      first = mine;
      return mine;
    };
    const getWallet = () => (first && who() === shown ? first : refresh());
    const ring = (name) => { try { if (window.vkSound) window.vkSound.play(name); } catch { /* no sound */ } };
    const daily = async () => {
      const use = ask();
      const data = await kit.send('POST', '/api/coins/daily');
      use(data.wallet);
      ring('coin');
      return data;
    };
    const buy = async (id) => {
      const use = ask();
      const data = await kit.send('POST', '/api/coins/buy', { item: String(id) });
      use(data.wallet);
      ring('success');
      return data;
    };
    const grant = (to) => kit.send('POST', '/api/coins/grant', to);

    // ---- the shop ----
    let items = [];
    let status = '';
    const act = async (button, work) => {
      button.disabled = true;
      status = '';
      try {
        await work(); // a change redraws the shop
      } catch (err) {
        status = err.message;
        if (err.status === 401) { await refresh(); return; }
        drawShop();
      }
    };
    function drawShop() {
      const close = kit.el('button', 'btn secondary', 'Close');
      close.type = 'button';
      close.addEventListener('click', closeShop);
      const actions = kit.el('div', 'sheet-actions');
      actions.append(close);
      const title = kit.el('h2', '', 'Coins');
      title.id = 'vk-coins-title';
      if (!wallet) {
        inner.replaceChildren(title, kit.el('p', '', status || 'Sign in to use coins.'), actions);
        return;
      }
      const parts = [title, kit.el('p', '', `Your coins: ${wallet.balance}`)];
      if (wallet.daily && wallet.daily.amount > 0) {
        const gift = kit.el('button', 'btn block', wallet.daily.ready ? `Collect today's gift: +${wallet.daily.amount}` : 'Gift collected. Come back tomorrow.');
        gift.type = 'button';
        gift.disabled = !wallet.daily.ready;
        gift.addEventListener('click', () => act(gift, daily));
        parts.push(gift);
      }
      if (items.length) {
        const rows = kit.el('div', 'list');
        for (const item of items) {
          const have = owns(item.id);
          const main = kit.el('div', 'row-main');
          main.append(kit.el('div', 'row-title', item.name));
          const about = [item.about, item.many && have ? `You have ${have}` : ''].filter(Boolean).join(' · ');
          if (about) main.append(kit.el('div', 'row-sub', about));
          const line = kit.el('div', 'row');
          line.append(main);
          if (have && !item.many) {
            line.append(kit.el('span', 'badge ok', 'Yours'));
          } else {
            const get = kit.el('button', 'btn quiet vk-coins-price', String(item.price));
            get.type = 'button';
            get.setAttribute('aria-label', `Get ${item.name} for ${item.price} coins`);
            get.disabled = wallet.balance < item.price;
            get.addEventListener('click', () => act(get, () => buy(item.id)));
            line.append(get);
          }
          rows.append(line);
        }
        parts.push(rows);
      }
      const note = kit.el('p', 'vk-coins-status', status);
      note.setAttribute('role', 'status');
      inner.replaceChildren(...parts, note, actions);
    }
    function closeShop() {
      if (!dialog) return;
      const gone = dialog;
      dialog = null;
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove();
    }
    /** Open the shop. Resolves once it is on screen. */
    const open = async () => {
      if (dialog && dialog.isConnected) return dialog;
      kit.css('vk-coins-css', CSS);
      status = '';
      const made = kit.el('dialog', 'vk-sheet');
      made.setAttribute('aria-labelledby', 'vk-coins-title');
      made.addEventListener('close', () => { if (dialog === made) closeShop(); });           // Esc
      made.addEventListener('click', (event) => { if (event.target === made) closeShop(); }); // a tap outside it
      dialog = made;
      inner = kit.el('div', 'vk-sheet-in');
      made.append(inner);
      document.body.append(made);
      drawShop();
      if (typeof made.showModal === 'function') made.showModal(); else made.setAttribute('open', '');
      try {
        const [list] = await Promise.all([catalog(), refresh()]);
        items = Array.isArray(list && list.items) ? list.items : [];
      } catch (err) {
        status = err.message;
      }
      if (dialog === made) drawShop();
      return made;
    };

    window.vkCoins = { balance, owns, wallet: getWallet, refresh, catalog, daily, buy, open, close: closeShop, grant };

    // A sign-in or sign-out changes whose wallet this is.
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => { refresh(); });
    kit.ready(() => {
      let spots = [...document.querySelectorAll('[data-vk="coins"]')];
      if (!spots.length) {
        // The starter's own app bar, when the page still has it.
        const bar = document.querySelector('header.appbar');
        if (bar) {
          const spot = kit.el('span');
          spot.dataset.vk = 'coins';
          bar.append(spot);
          spots = [spot];
        }
      }
      if (spots.length) kit.css('vk-coins-css', CSS);
      for (const spot of spots) {
        if (spot.querySelector('button.vk-coins-chip')) continue;
        const chip = kit.el('button', 'badge accent vk-coins-chip');
        chip.type = 'button';
        chip.hidden = true;
        chip.addEventListener('click', () => { open(); });
        spot.append(chip);
      }
      getWallet();
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] coins:', err);
  }
})();
