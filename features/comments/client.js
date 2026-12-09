// comments, the page side: a thread under anything.
// (Server side and what is saved: features/comments/server.js.)
//
// In the page, with no code:
//
//   <div data-vk="comments" data-target="post-12"></div>    a thread is drawn here
//
// From the app's own code:
//
//   vkComments.mount(el, target)    draw the thread for `target` inside el
//   vkComments.list(target)         Promise of { target, signedIn, comments: [{ id, name, text, at, mine, hidden? }] }
//   vkComments.add(target, text)    Promise of the new comment (signed-in people only)
//   vkComments.hide(id, hidden)     the owner only: hide one, or show it again
//   document.addEventListener('vk-comments', (e) => e.detail)   after each change: { target } or { id }
//
// `target` is any name the app gives the thing being talked about (up to 120
// characters). Everyone reads; only a signed-in person writes; a comment is at
// most 1000 characters. A hidden comment is shown to the owner only.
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

    const MAX_TEXT = 1000;
    const CSS = '.vk-comments .row{align-items:flex-start}.vk-comments .list{margin-block-end:1rem}.vk-comment-text{margin-block:.125rem;font-size:.9375rem;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}.vk-comment-hidden{opacity:.55}.vk-comments-note{margin-block-end:1rem;font-size:var(--text-sm,.875rem);color:var(--mute,#767676)}.vk-comments form .btn{margin-block-start:0}';

    const list = (target) => kit.send('GET', `/api/comments/list?target=${encodeURIComponent(String(target))}`);
    const changed = (target) => document.dispatchEvent(new CustomEvent('vk-comments', { detail: { target: String(target) } }));
    const add = async (target, text) => {
      const data = await kit.send('POST', '/api/comments/add', { target: String(target), text: String(text) });
      changed(target);
      return data.comment;
    };
    const hide = async (id, hidden) => {
      const data = await kit.send('POST', '/api/comments/hide', { id: String(id), hidden: hidden !== false });
      document.dispatchEvent(new CustomEvent('vk-comments', { detail: { id: String(id) } })); // no target: every thread redraws
      return data;
    };

    const when = (at) => {
      const date = new Date(at);
      if (Number.isNaN(date.getTime())) return '';
      try { return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return date.toLocaleString(); }
    };

    // Every thread on the page: its element -> what it shows.
    const threads = new Map();

    const row = (comment, isOwner, index) => {
      const line = kit.el('div', comment.hidden ? 'row vk-comment-hidden' : 'row');
      line.style.setProperty('--i', String(Math.min(index, 8)));
      const name = comment.name || 'Someone';
      const main = kit.el('div', 'row-main');
      const title = kit.el('div', 'row-title', comment.mine ? `${name} (you)` : name);
      if (comment.hidden) {
        title.append(' ', kit.el('span', 'badge', 'Hidden'));
      }
      main.append(title, kit.el('div', 'vk-comment-text', comment.text), kit.el('div', 'row-sub', when(comment.at)));
      line.append(kit.el('span', 'avatar', name.trim().slice(0, 1) || '?'), main);
      if (isOwner) {
        const toggle = kit.el('button', 'btn quiet', comment.hidden ? 'Show' : 'Hide');
        toggle.type = 'button';
        toggle.addEventListener('click', async () => {
          toggle.disabled = true;
          try {
            await hide(comment.id, !comment.hidden);
          } catch (err) {
            kit.say(err.message, true);
            toggle.disabled = false;
          }
        });
        line.append(toggle);
      }
      return line;
    };

    /** Read the thread again and draw it. What the person is typing is left alone. */
    const draw = async (thread) => {
      const turn = ++thread.turn;
      let data;
      let isOwner = false;
      try {
        [data, isOwner] = await Promise.all([list(thread.target), kit.owner()]);
      } catch (err) {
        if (turn !== thread.turn) return;
        thread.note.textContent = err.message;
        thread.note.hidden = false;
        return;
      }
      if (turn !== thread.turn) return; // a newer read is on its way
      const comments = Array.isArray(data.comments) ? data.comments : [];
      const rows = kit.el('div', 'list');
      comments.forEach((comment, index) => rows.append(row(comment, isOwner, index)));
      thread.rows.replaceChildren(...(comments.length ? [rows] : []));
      thread.form.hidden = !data.signedIn;
      thread.note.textContent = data.signedIn ? (comments.length ? '' : 'No comments yet. Write the first one.') : (comments.length ? 'Sign in to comment.' : 'No comments yet. Sign in to write the first one.');
      thread.note.hidden = !thread.note.textContent;
    };

    const mount = (el, target) => {
      const name = String(target === undefined || target === null ? (el && el.dataset.target) || '' : target);
      if (!el || !name) return null;
      const old = threads.get(el);
      if (old && old.target === name && el.contains(old.box)) { draw(old); return old.box; }
      kit.css('vk-comments-css', CSS);

      const box = kit.el('div', 'vk-comments');
      const rows = kit.el('div');
      const note = kit.el('p', 'vk-comments-note');
      note.hidden = true;
      const form = kit.el('form');
      form.noValidate = true;
      form.hidden = true;
      const field = kit.el('div', 'field');
      const id = `vk-comment-${Math.random().toString(36).slice(2, 10)}`;
      const label = kit.el('label', '', 'Add a comment');
      label.htmlFor = id;
      const text = kit.el('textarea');
      text.id = id;
      text.maxLength = MAX_TEXT;
      text.rows = 3;
      const hint = kit.el('span', 'hint', `Up to ${MAX_TEXT} characters.`);
      hint.setAttribute('role', 'status');
      field.append(label, text, hint);
      const post = kit.el('button', 'btn', 'Post');
      post.type = 'submit';
      form.append(field, post);
      box.append(rows, note, form);

      const thread = { target: name, box, rows, note, form, turn: 0 };
      const tell = (message, bad) => {
        hint.textContent = message;
        field.classList.toggle('invalid', !!bad);
      };
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const words = text.value.trim();
        if (!words) { tell('Write something first.', true); text.focus(); return; }
        post.disabled = true;
        post.setAttribute('aria-busy', 'true');
        try {
          await add(name, words); // every thread for this target redraws on the 'vk-comments' event
          text.value = '';
          tell(`Up to ${MAX_TEXT} characters.`, false);
        } catch (err) {
          tell(err.message, true);
          if (err.status === 401) draw(thread);
        }
        post.disabled = false;
        post.removeAttribute('aria-busy');
      });

      el.replaceChildren(box);
      threads.set(el, thread);
      draw(thread);
      return box;
    };

    const redraw = (target) => {
      for (const [el, thread] of threads) {
        if (!el.isConnected) { threads.delete(el); continue; } // the app took that part of the page away
        if (target === undefined || thread.target === target) draw(thread);
      }
    };

    window.vkComments = { mount, list, add, hide };

    document.addEventListener('vk-comments', (event) => redraw(event.detail && event.detail.target));
    // A sign-in or sign-out changes who may write and which comments are "yours".
    for (const name of ['vk-session', 'vk-sign-in']) document.addEventListener(name, () => redraw());
    kit.ready(() => {
      for (const spot of document.querySelectorAll('[data-vk="comments"][data-target]')) mount(spot);
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] comments:', err);
  }
})();
