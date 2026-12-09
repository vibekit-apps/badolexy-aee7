// ai, the page side: a chat with an AI helper that can also read photos.
// (Server side, the limits and the line that says what the helper is for:
// features/ai/server.js. To change how the helper answers, edit SYSTEM there.)
//
// With the flag on, an "Ask AI" button floats in the bottom corner; a tap opens
// the chat. To put that button somewhere else:
//
//   <span data-vk="ai"></span>
//
// From the app's own code:
//
//   vkAi.open()                      open the chat
//   vkAi.close()                     close it (the conversation is kept)
//   vkAi.clear()                     start a new conversation
//   vkAi.ask('Name three soups')     one question, no chat: Promise of the answer's text
//   vkAi.ask('What is this?', [dataUrl])   the same with photos (data URLs, at most 4;
//                                          shrinkPhoto(file) in shrink-photo.js makes one)
//
// The conversation lives in this page only: nothing is saved, and a reload, a
// sign-in or a sign-out starts a new one. Each ask sends the newest messages that
// fit the server's limits.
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

    const CSS = 'button.vk-ai-open{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;inline-size:auto;min-block-size:3rem;margin:0;padding:0 1.125rem;border:0;border-radius:999px;background:var(--accent,#2563eb);color:var(--on-accent,#fff);font:inherit;font-size:var(--text-sm,.875rem);font-weight:700;line-height:1;box-shadow:0 .5rem 1.5rem rgba(0,0,0,.25);cursor:pointer}button.vk-ai-fab{position:fixed;inset-block-end:calc(1.25rem + env(safe-area-inset-bottom));inset-inline-end:1.25rem;z-index:30}body:has(nav.tabbar) button.vk-ai-fab{inset-block-end:calc(var(--tabbar,4rem) + 1rem)}.vk-ai-ico{flex:none;inline-size:1.25rem;block-size:1.25rem;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}'
      + 'dialog.vk-ai{position:fixed;inset-block:var(--vk-ai-top,0px) auto;inset-inline:0;z-index:70;box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:none;block-size:var(--vk-ai-h,100dvh);min-block-size:0;max-block-size:none;margin:0;padding:0;border:0;overflow:hidden;background:var(--bg,#fff);color:var(--fg,#111);font-size:1rem;-webkit-backdrop-filter:none;backdrop-filter:none;animation:none}dialog.vk-ai[open]{display:flex;align-items:stretch;justify-content:center}dialog.vk-ai::backdrop{background:rgba(0,0,0,.4)}dialog.vk-ai [hidden]{display:none!important}.vk-ai-panel{display:flex;flex-direction:column;box-sizing:border-box;inline-size:100%;min-block-size:0;background:var(--bg,#fff)}'
      + '.vk-ai-top{display:flex;align-items:center;gap:.25rem;padding-block:calc(.5rem + env(safe-area-inset-top)) .5rem;padding-inline:calc(1rem + env(safe-area-inset-left)) calc(.5rem + env(safe-area-inset-right));border-block-end:1px solid var(--border,#ddd)}dialog.vk-ai h2{flex:1;margin:0;color:inherit;font-size:var(--text-lg,1.125rem);font-weight:800;line-height:1.2}dialog.vk-ai button{display:inline-flex;align-items:center;justify-content:center;flex:none;inline-size:auto;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:0 .75rem;border:0;border-radius:999px;background:none;color:inherit;font:inherit;font-size:var(--text-sm,.875rem);font-weight:700;line-height:1;box-shadow:none;cursor:pointer}dialog.vk-ai button:disabled{opacity:.4;cursor:default}dialog.vk-ai button.vk-ai-send{padding:0;background:var(--accent,#2563eb);color:var(--on-accent,#fff)}'
      + '.vk-ai-log{display:flex;flex:1;flex-direction:column;gap:.5rem;min-block-size:0;overflow-y:auto;overscroll-behavior:contain;padding-block:1rem;padding-inline:calc(1rem + env(safe-area-inset-left)) calc(1rem + env(safe-area-inset-right))}.vk-ai-list{display:flex;flex-direction:column;gap:.5rem}dialog.vk-ai .vk-ai-hint{max-inline-size:18rem;margin:auto;color:var(--mute,#666);font-size:var(--text-sm,.875rem);text-align:center}.vk-ai-msg{max-inline-size:85%;padding:.625rem .875rem;border-radius:1.125rem;line-height:1.45;overflow-wrap:anywhere}.vk-ai-me{align-self:flex-end;border-end-end-radius:.375rem;background:var(--accent,#2563eb);color:var(--on-accent,#fff)}.vk-ai-them{align-self:flex-start;border:1px solid var(--border,#ddd);border-end-start-radius:.375rem;background:var(--card,#f4f4f5)}dialog.vk-ai .vk-ai-msg p{margin:0;color:inherit;font-size:1rem;white-space:pre-wrap}'
      + '.vk-ai-pics{display:flex;flex-wrap:wrap;gap:.375rem}.vk-ai-pics:not(:last-child){margin-block-end:.5rem}.vk-ai-pics img,.vk-ai-chip img{display:block;inline-size:4.5rem;max-inline-size:none;block-size:4.5rem;border-radius:.75rem;object-fit:cover}.vk-ai-dots{display:flex;gap:.25rem;padding-block:.4375rem}.vk-ai-dots i{inline-size:.4375rem;block-size:.4375rem;border-radius:50%;background:currentColor;opacity:.3;animation:vk-ai-dot 1.2s infinite}.vk-ai-dots i:nth-child(2){animation-delay:.2s}.vk-ai-dots i:nth-child(3){animation-delay:.4s}@keyframes vk-ai-dot{30%{opacity:1;transform:translateY(-.1875rem)}60%{opacity:.3;transform:none}}@media (prefers-reduced-motion:reduce){.vk-ai-dots i{opacity:.6;animation:none}}'
      + 'dialog.vk-ai .vk-ai-status{margin:0;padding-inline:1rem;color:var(--danger,#c62828);font-size:var(--text-sm,.875rem);text-align:center}dialog.vk-ai .vk-ai-status:not(:empty){padding-block-end:.5rem}dialog.vk-ai form{margin:0;padding-block:.5rem calc(.5rem + env(safe-area-inset-bottom));padding-inline:calc(.5rem + env(safe-area-inset-left)) calc(.5rem + env(safe-area-inset-right));border-block-start:1px solid var(--border,#ddd);background:var(--card,#fff)}dialog.vk-ai.vk-ai-keys form{padding-block-end:.5rem}.vk-ai-chips{display:flex;gap:.75rem;padding:.5rem .5rem .625rem}.vk-ai-chips:empty{display:none}.vk-ai-chip{position:relative}dialog.vk-ai button.vk-ai-drop{position:absolute;inset-block-start:-.5rem;inset-inline-end:-.5rem;min-inline-size:1.75rem;min-block-size:1.75rem;padding:0;background:var(--fg,#111);color:var(--bg,#fff)}button.vk-ai-drop::before{content:"";position:absolute;inset:-.5rem}.vk-ai-drop .vk-ai-ico{inline-size:.875rem;block-size:.875rem}'
      + '.vk-ai-bar{display:flex;align-items:flex-end;gap:.375rem}dialog.vk-ai textarea{flex:1;box-sizing:border-box;inline-size:auto;min-inline-size:0;block-size:2.75rem;min-block-size:2.75rem;max-block-size:9rem;margin:0;padding:.625rem .875rem;border:1px solid var(--field-border,var(--border,#ccc));border-radius:1.375rem;background:var(--raise,var(--bg,#fff));color:inherit;font:inherit;font-size:1rem;line-height:1.4;resize:none;box-shadow:none}dialog.vk-ai textarea:focus{border-color:var(--accent,#2563eb)}'
      + '@media (min-width:40rem){dialog.vk-ai{padding:1.5rem;background:none}dialog.vk-ai[open]{align-items:flex-end;justify-content:flex-end}.vk-ai-panel{max-inline-size:24rem;block-size:100%;max-block-size:38rem;border:1px solid var(--border,#ddd);border-radius:var(--radius,20px);overflow:hidden;box-shadow:0 1rem 3rem rgba(0,0,0,.35)}.vk-ai-top{padding-block:.5rem;padding-inline:1rem .5rem}.vk-ai-log{padding-inline:1rem}dialog.vk-ai form{padding:.5rem}}';

    // One ask may carry this much. The server checks the same limits (with its own
    // first line counted in), so the page stays a little under them.
    const ROOM = 20000;                        // characters
    const MAX_TURNS = 31;                      // messages
    const MAX_PHOTOS = 4;
    const MAX_PHOTO_BYTES = 12 * 1024 * 1024;  // all photos together
    const TOO_MANY = `At most ${MAX_PHOTOS} photos at a time`;
    const TOO_BIG = 'Those photos are too big together. Send fewer or smaller ones.';
    const SVG = 'http://www.w3.org/2000/svg';
    const ICONS = {
      spark: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z',
      camera: 'M4 8h3l1.5-2h7L17 8h3v11H4zM12 10.5a3 3 0 100 6 3 3 0 000-6z',
      send: 'M12 19V5M6 11l6-6 6 6',
      close: 'M6 6l12 12M18 6L6 18',
    };

    let turns = [];        // the conversation: { role, text, photos: [data URL] }
    let picked = [];       // photos waiting to go with the next message (data URLs)
    let draft = '';        // what is typed and not sent yet; kept while the chat is closed
    let busy = false;      // an answer is on its way
    let shrinking = false; // a photo is being made small
    let status = '';       // the calm line under the chat: what went wrong, in words
    let run = 0;           // goes up with each new conversation: an answer to an older one is dropped
    let whose = kit.token(); // the session token the conversation began under
    let dialog = null;     // the open chat, if any
    let ui = null;         // its parts

    const bytesOf = (url) => Math.floor((url.length - url.indexOf(',') - 1) * 3 / 4);
    const weigh = (photos) => photos.reduce((sum, url) => sum + bytesOf(url), 0);
    /** What one message carries: its text, or a list of parts when photos go with it. */
    const content = (text, photos) => (photos.length
      ? [...(text ? [{ type: 'text', text }] : []), ...photos.map((url) => ({ type: 'image_url', image_url: { url } }))]
      : text);
    const chat = (messages) => kit.send('POST', '/api/ai/chat', { messages }).then((data) => data.text);
    /** One question, no chat window. Resolves to the answer's text; rejects with a message fit to show. */
    const ask = (text, photos) => chat([{ role: 'user', content: content(String(text), Array.isArray(photos) ? photos : []) }]);

    /**
     * The conversation as one ask. It is read from the newest message back and
     * stops where the room runs out, so the oldest turns are the ones left out.
     * Photos count the same way: the newest go as photos, an older one as a word.
     */
    const fit = () => {
      const out = [];
      let chars = 0;
      let count = 0;
      let bytes = 0;
      for (let i = turns.length - 1; i >= 0 && out.length < MAX_TURNS; i--) {
        const turn = turns[i];
        const photos = [];
        for (const url of turn.photos) {
          if (count === MAX_PHOTOS || bytes + bytesOf(url) > MAX_PHOTO_BYTES) break;
          count += 1;
          bytes += bytesOf(url);
          photos.push(url);
        }
        const text = turn.text || (photos.length ? '' : '(photo)');
        if (out.length && chars + text.length > ROOM) break;
        chars += text.length;
        out.unshift({ role: turn.role, content: content(text, photos) });
      }
      while (out[0].role !== 'user') out.shift(); // an ask opens with the person's own words
      return out;
    };

    // ---- the chat ----
    const coarse = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer:coarse)').matches;
    const icon = (d) => {
      const svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('class', 'vk-ai-ico');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      svg.append(path);
      return svg;
    };
    /** A round button that shows an icon and is named for a screen reader. */
    const iconButton = (cls, name, d, onTap) => {
      const button = kit.el('button', cls);
      button.type = 'button';
      button.setAttribute('aria-label', name);
      button.append(icon(d));
      if (onTap) button.addEventListener('click', onTap);
      return button;
    };
    const picture = (url) => {
      const img = kit.el('img');
      img.src = url;
      img.alt = 'Photo';
      return img;
    };
    const bubble = (turn) => {
      const box = kit.el('div', `vk-ai-msg ${turn.role === 'user' ? 'vk-ai-me' : 'vk-ai-them'}`);
      if (turn.photos.length) {
        const row = kit.el('div', 'vk-ai-pics');
        row.append(...turn.photos.map(picture));
        box.append(row);
      }
      if (turn.text) box.append(kit.el('p', '', turn.text)); // text only: an answer is never read as HTML
      return box;
    };

    /** Show what changed. Only new messages are added, so a screen reader reads each one once. */
    function draw() {
      if (!dialog) return;
      if (turns.length < ui.drawn) {
        ui.list.replaceChildren();
        ui.drawn = 0;
      }
      for (; ui.drawn < turns.length; ui.drawn += 1) ui.list.append(bubble(turns[ui.drawn]));
      ui.hint.hidden = turns.length > 0;
      ui.wait.hidden = !busy;
      ui.fresh.hidden = turns.length === 0;
      ui.chips.replaceChildren(...picked.map((url) => {
        const chip = kit.el('div', 'vk-ai-chip');
        chip.append(picture(url), iconButton('vk-ai-drop', 'Remove photo', ICONS.close, () => {
          picked = picked.filter((one) => one !== url);
          draw();
        }));
        return chip;
      }));
      if (ui.text.value !== draft) ui.text.value = draft;
      // The box grows with what is typed, up to a few lines.
      ui.text.style.blockSize = 'auto';
      ui.text.style.blockSize = `${Math.min(ui.text.scrollHeight, 144)}px`;
      ui.note.textContent = status;
      ui.send.disabled = busy || shrinking || (!draft.trim() && !picked.length);
      ui.photo.disabled = busy || shrinking || picked.length >= MAX_PHOTOS;
      ui.log.scrollTop = ui.log.scrollHeight;
    }

    const send = async () => {
      renew();
      const text = draft.trim();
      if (busy || shrinking || (!text && !picked.length)) return;
      const mine = { role: 'user', text, photos: picked };
      const at = run;
      turns.push(mine);
      picked = [];
      draft = '';
      status = '';
      busy = true;
      draw();
      try {
        const answer = await chat(fit());
        if (stale(at)) return;
        turns.push({ role: 'assistant', text: answer, photos: [] });
      } catch (err) {
        if (stale(at)) return;
        // Not answered: the message goes back in the box, ready to send again.
        turns.splice(turns.indexOf(mine), 1);
        draft = [mine.text, draft].filter(Boolean).join('\n');
        picked = [...mine.photos, ...picked].slice(0, MAX_PHOTOS);
        status = err.message;
      }
      busy = false;
      draw();
    };

    /** Make each chosen photo small on this device, then show it as a chip. `at`: the conversation the picker was opened for. */
    const addPhotos = async (files, at) => {
      if (stale(at)) return; // chosen for a conversation that has ended since the picker opened
      shrinking = true;
      status = '';
      draw();
      for (const file of files) {
        if (picked.length >= MAX_PHOTOS) { status = TOO_MANY; break; }
        try {
          const { dataUrl } = await window.shrinkPhoto(file);
          if (stale(at)) return;
          if (weigh(picked) + bytesOf(dataUrl) > MAX_PHOTO_BYTES) throw new Error(TOO_BIG);
          picked.push(dataUrl);
        } catch (err) {
          if (stale(at)) return;
          status = err.message;
          break;
        }
      }
      shrinking = false;
      draw();
    };

    /** Start a new conversation. */
    const clear = () => {
      run += 1;
      whose = kit.token();
      turns = [];
      picked = [];
      draft = '';
      status = '';
      busy = false;
      shrinking = false;
      draw();
    };
    /** Start over when the session token is no longer the one the conversation began under. */
    const renew = () => { if (kit.token() !== whose) clear(); };
    /** True when an answer or a photo that began in conversation `at` no longer belongs here: a newer one began, or the token moved meanwhile. */
    const stale = (at) => {
      renew();
      return at !== run;
    };

    function build() {
      const title = kit.el('h2', '', 'Ask AI');
      title.id = 'vk-ai-title';
      const fresh = kit.el('button', 'vk-ai-fresh', 'New chat');
      fresh.type = 'button';
      fresh.addEventListener('click', clear);
      const top = kit.el('div', 'vk-ai-top');
      top.append(title, fresh, iconButton('vk-ai-x', 'Close', ICONS.close, close));

      const canSee = typeof window.shrinkPhoto === 'function'; // the starter's own photo helper; without it there is no photo button
      const hint = kit.el('p', 'vk-ai-hint', canSee ? 'Ask a question, or add a photo and ask about it.' : 'Ask a question to get started.');
      const list = kit.el('div', 'vk-ai-list');
      list.setAttribute('role', 'log');
      list.setAttribute('aria-live', 'polite');
      const wait = kit.el('div', 'vk-ai-msg vk-ai-them');
      const dots = kit.el('div', 'vk-ai-dots');
      dots.setAttribute('role', 'img');
      dots.setAttribute('aria-label', 'Thinking');
      dots.append(kit.el('i'), kit.el('i'), kit.el('i'));
      wait.append(dots);
      const log = kit.el('div', 'vk-ai-log');
      log.append(hint, list, wait);
      const note = kit.el('p', 'vk-ai-status');
      note.setAttribute('role', 'status');

      const file = kit.el('input');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg,image/webp,image/gif';
      file.multiple = true;
      file.hidden = true;
      file.addEventListener('change', () => {
        const chosen = [...file.files];
        file.value = ''; // so the same photo can be chosen again
        if (chosen.length) addPhotos(chosen, opened);
      });
      let opened = run; // the conversation the picker was last opened for: what it brings back belongs there
      const photo = iconButton('vk-ai-photo', 'Add a photo', ICONS.camera, () => {
        renew();
        opened = run;
        file.click();
      });
      photo.hidden = !canSee;
      const text = kit.el('textarea');
      text.rows = 1;
      text.maxLength = 4000;
      text.placeholder = 'Message';
      text.setAttribute('aria-label', 'Message');
      text.addEventListener('input', () => {
        draft = text.value;
        draw();
      });
      text.addEventListener('keydown', (event) => {
        // With a real keyboard Enter sends and Shift+Enter starts a new line. On a phone Enter is a new line.
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || coarse()) return;
        event.preventDefault();
        send();
      });
      const go = iconButton('vk-ai-send', 'Send', ICONS.send);
      go.type = 'submit';
      const chips = kit.el('div', 'vk-ai-chips');
      const bar = kit.el('div', 'vk-ai-bar');
      bar.append(photo, text, go);
      const form = kit.el('form');
      form.append(chips, bar, file);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        send();
      });

      const panel = kit.el('div', 'vk-ai-panel');
      panel.append(top, log, note, form);
      ui = { log, list, hint, wait, note, chips, photo, text, send: go, fresh, drawn: 0 };
      return panel;
    }

    /**
     * Keep the chat inside the part of the screen the keyboard leaves free. A phone
     * draws its keyboard over the page without telling the layout, so the box would
     * sit under it: the visual viewport says what is really in view.
     */
    const place = () => {
      const view = window.visualViewport;
      if (!dialog || !view) return;
      dialog.style.setProperty('--vk-ai-h', `${Math.round(view.height)}px`);
      dialog.style.setProperty('--vk-ai-top', `${Math.round(view.offsetTop)}px`);
      dialog.classList.toggle('vk-ai-keys', window.innerHeight - view.height > 120); // the keyboard covers the home bar's safe area
      ui.log.scrollTop = ui.log.scrollHeight;
    };
    if (window.visualViewport) for (const name of ['resize', 'scroll']) window.visualViewport.addEventListener(name, place);

    function close() {
      if (!dialog) return;
      const gone = dialog;
      dialog = null;
      ui = null;
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove();
    }
    /** Open the chat, with the conversation so far. */
    const open = () => {
      if (dialog && dialog.isConnected) return dialog;
      renew();
      kit.css('vk-ai-css', CSS);
      const made = kit.el('dialog', 'vk-ai');
      made.setAttribute('aria-labelledby', 'vk-ai-title');
      made.addEventListener('close', () => { if (dialog === made) close(); });           // Esc
      made.addEventListener('click', (event) => { if (event.target === made) close(); }); // a tap outside it, on a wide screen
      dialog = made;
      made.append(build());
      document.body.append(made);
      if (typeof made.showModal === 'function') made.showModal(); else made.setAttribute('open', '');
      place();
      draw();
      if (!coarse()) ui.text.focus(); // on a phone the keyboard waits for a tap, so the chat is seen whole first
      return made;
    };

    window.vkAi = { open, close, clear, ask };

    // A conversation belongs to one sign-in. Whenever the person or their session
    // changes, it starts over: the conversation, what was typed, and an answer or a
    // photo still on its way all go (clear() drops those). That is every sign-in and
    // every sign-out, so a visitor who signs in starts a fresh chat too, and nobody is
    // ever shown what the person before them asked. The sign-in feature says
    // 'vk-sign-in' for it; the mobile starter says 'vk-reset', the moment a session ends
    // or its login saves a new token.
    for (const name of ['vk-sign-in', 'vk-reset']) document.addEventListener(name, clear);
    // 'vk-session' is also said when nothing changed, so there the token decides (renew()).
    // The chat asks the same each time it opens or sends, and an answer or a photo asks it
    // when it comes back (stale()): one that began under another token is dropped.
    document.addEventListener('vk-session', renew);
    kit.ready(() => {
      kit.css('vk-ai-css', CSS);
      const opener = (cls) => {
        const button = kit.el('button', cls);
        button.type = 'button';
        button.append(icon(ICONS.spark), kit.el('span', '', 'Ask AI'));
        button.addEventListener('click', open);
        return button;
      };
      const spots = [...document.querySelectorAll('[data-vk="ai"]')];
      for (const spot of spots) if (!spot.querySelector('button.vk-ai-open')) spot.append(opener('vk-ai-open'));
      if (!spots.length) document.body.append(opener('vk-ai-open vk-ai-fab'));
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] ai:', err);
  }
})();
