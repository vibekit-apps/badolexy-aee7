// sound: short sounds for taps and results, made in the browser (no audio files).
// This feature has no server side.
//
// In the page, with no code:
//
//   <button data-vk-sound="success">Save</button>    plays when it is tapped
//   <span data-vk="sound"></span>                    a sound on / off button is put here
//
// From the app's own code:
//
//   vkSound.play('tap' | 'success' | 'error' | 'coin')
//   vkSound.mute(true)     off (false = on); the choice is remembered on this device
//   vkSound.muted()        true or false
//   vkSound.names          the sounds there are
//
// A browser plays nothing until the person has touched the page once, so a sound
// asked for before that is skipped. The starter's tab bar plays 'tap' by itself.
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

    const MUTED = 'vk-sound-muted';
    // Each sound: notes of [pitch in Hz, starts after seconds, lasts seconds], and a wave shape.
    const SOUNDS = {
      tap: { wave: 'sine', notes: [[660, 0, 0.05]] },
      success: { wave: 'sine', notes: [[523, 0, 0.09], [784, 0.09, 0.16]] },
      error: { wave: 'triangle', notes: [[220, 0, 0.12], [165, 0.12, 0.2]] },
      coin: { wave: 'square', notes: [[988, 0, 0.07], [1319, 0.07, 0.22]] },
    };
    const LOUD = 0.15; // quiet on purpose: these sit under the app, not on top of it

    let quiet = false;
    try { quiet = localStorage.getItem(MUTED) === '1'; } catch { /* storage is closed: sound stays on for this visit */ }
    let audio = null;
    let touched = false;

    const context = () => {
      if (audio) return audio;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || !touched) return null;
      audio = new Ctx();
      return audio;
    };
    const play = (name) => {
      try {
        const sound = Object.prototype.hasOwnProperty.call(SOUNDS, name) ? SOUNDS[name] : null;
        if (!sound || quiet) return false;
        const ctx = context();
        if (!ctx) return false;
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        for (const [pitch, after, lasts] of sound.notes) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = sound.wave;
          osc.frequency.value = pitch;
          // A square wave sounds louder than a sine at the same level.
          const level = sound.wave === 'square' ? LOUD * 0.5 : LOUD;
          gain.gain.setValueAtTime(0.0001, now + after);
          gain.gain.exponentialRampToValueAtTime(level, now + after + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + after + lasts);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + after);
          osc.stop(now + after + lasts + 0.02);
        }
        return true;
      } catch {
        return false; // no sound is never an error the person should see
      }
    };

    const muted = () => quiet;
    const paint = (button) => { button.textContent = quiet ? 'Sound off' : 'Sound on'; };
    const mute = (off) => {
      quiet = off === undefined ? true : !!off;
      try { localStorage.setItem(MUTED, quiet ? '1' : '0'); } catch { /* remembered for this visit only */ }
      for (const button of document.querySelectorAll('button.vk-sound-toggle')) paint(button);
      document.dispatchEvent(new CustomEvent('vk-sound', { detail: { muted: quiet } }));
      return quiet;
    };

    window.vkSound = { play, mute, muted, names: Object.keys(SOUNDS) };

    // The first touch is what lets a browser play sound at all.
    const first = () => { touched = true; };
    for (const name of ['pointerdown', 'keydown', 'touchstart']) document.addEventListener(name, first, { capture: true, passive: true });

    document.addEventListener('click', (event) => {
      const from = event.target && event.target.closest ? event.target : null;
      if (!from) return;
      touched = true;
      const named = from.closest('[data-vk-sound]');
      if (named) { play(named.dataset.vkSound); return; }
      if (from.closest('.tab[data-screen]')) play('tap');
    });

    kit.ready(() => {
      for (const spot of document.querySelectorAll('[data-vk="sound"]')) {
        if (spot.querySelector('button.vk-sound-toggle')) continue;
        const button = kit.el('button', 'btn secondary vk-sound-toggle');
        button.type = 'button';
        button.addEventListener('click', () => {
          mute(!quiet);
          play('tap');
        });
        paint(button);
        spot.append(button);
      }
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] sound:', err);
  }
})();
