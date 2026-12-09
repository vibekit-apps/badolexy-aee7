// comments: signed-in people leave a short note under anything with an id (an
// item, a post, a photo); everyone can read them; the owner can hide one.
//
//   GET  /api/comments/list?target=<id>       -> { target, signedIn, comments: [{ id, name, text, at, mine, hidden? }] }
//   POST /api/comments/add   { target, text } -> 201 { comment }        (signed in)
//   POST /api/comments/hide  { id, hidden }   -> { id, hidden }         (owner)
//
// Who is writing comes from the app's accounts: the sign-in feature's
// (ctx.userFor), else the starter's own lib/auth.js. With neither, reading still
// works and adding answers 401. A comment keeps the writer's name as it was that
// day and never their email. Hidden ones are left out for everyone but the owner.
//
// Saved one file per comment (guard.records), named by the comment's id:
//   lib/data/comments/<id>.json   { target, userId, name, text, at, hidden? }
// so adding or hiding one comment never rewrites another, whichever copy of the
// app took it (a deploy runs two for a moment on the same disk).
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

// An id is <which thing>-<when>-<random>: a hash of the target, the time in
// milliseconds, a random tail. So one thing's comments, and the oldest of all, are
// found from the file names alone, and sorting the names puts the oldest first.
const ID = /^[0-9a-f]{16}-[0-9a-z]{9}-[0-9a-f]{12}$/;
const tagOf = (target) => crypto.createHash('sha256').update(target).digest('hex').slice(0, 16);
const newId = (target) => `${tagOf(target)}-${Date.now().toString(36).padStart(9, '0')}-${crypto.randomBytes(6).toString('hex')}`;
const age = (id) => id.slice(17); // the id without its target: when, then the random tail
const MAX_TEXT = 1000;        // characters in one comment
const MAX_TARGET = 120;       // characters in the id of the thing commented on
const MAX_PER_TARGET = 200;   // comments kept under one thing; the oldest goes
const MAX_ALL = 5000;         // comments kept in all; the oldest goes
const MAX_BODY = 8 * 1024;

// The starter's own accounts, if it still has them. Resolved once, here. Gone or
// rewritten is fine: adding then answers "Sign in to comment".
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] comments: lib/auth.js did not load, nobody can add a comment:', err && err.message);
}

/** The signed-in user for a request, or null: the sign-in feature's accounts (ctx.userFor), else the starter's. */
function userFor(ctx, req) {
  if (typeof ctx.userFor === 'function') return ctx.userFor(req);
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

/** True when this request is the app's owner. Never throws: a doubt is "no". */
function isOwner(ctx, req) {
  try { return !!(ctx.owner && typeof ctx.owner.isOwner === 'function' && ctx.owner.isOwner(req)); } catch { return false; }
}

/** Every saved comment's id. A file in the folder that is not named like one is not ours. */
const idsOf = (notes) => notes.names().filter((id) => ID.test(id));

/**
 * The comments the caps drop, worked out from one list of the saved ids and nothing
 * else: walking from the newest, a comment stays while its thread has kept fewer than
 * MAX_PER_TARGET and all the threads fewer than MAX_ALL.
 *
 * Two copies of the app taking a comment at one moment each run this on the list they
 * see. On the same list they drop the same ones. On a list without the other's new
 * comment, a copy drops only ones the fuller list drops too, and a list that has
 * already lost some of those gives the rest. So the two together drop what one copy
 * seeing everything would, and no more.
 */
function overCaps(ids) {
  const newestFirst = ids.slice().sort((a, b) => {
    const x = age(a);
    const y = age(b);
    return x > y || (x === y && a > b) ? -1 : 1;
  });
  const keptIn = new Map(); // thread -> how many of its comments stay
  const drop = [];
  let kept = 0;
  for (const id of newestFirst) {
    const thread = id.slice(0, 16);
    const n = keptIn.get(thread) || 0;
    if (n < MAX_PER_TARGET && kept < MAX_ALL) {
      keptIn.set(thread, n + 1);
      kept += 1;
    } else {
      drop.push(id);
    }
  }
  return drop;
}

/**
 * One comment as saved, or null. For a thread: one that went meanwhile, or that
 * cannot be read (guard has logged which file), is left out and the rest still show.
 */
function saved(notes, id) {
  let comment = null;
  try { comment = notes.read(id); } catch { return null; }
  return comment && typeof comment === 'object' && typeof comment.text === 'string' ? comment : null;
}

/** A target id from a query or a body: trimmed, 1..MAX_TARGET characters, or '' when it is not one. */
function targetOf(value) {
  const target = typeof value === 'string' ? value.trim() : '';
  return target && target.length <= MAX_TARGET ? target : '';
}

/** What a reader gets: no user id, no email. `mine` lets the page mark the reader's own. */
function shown(id, comment, user, owner) {
  const out = { id, name: comment.name || 'Someone', text: comment.text, at: comment.at, mine: !!(user && user.id === comment.userId) };
  if (owner && comment.hidden) out.hidden = true;
  return out;
}

function routes(ctx) {
  const { json, store, ownerOnly } = ctx;
  const notes = guard.records(store, 'comments');
  return {
    'GET /api/comments/list': guard.answer(json, (req, res) => {
      const target = targetOf(new URL(req.url, 'http://x').searchParams.get('target'));
      if (!target) throw guard.fail(400, 'Say what the comments are about');
      const user = userFor(ctx, req);
      const owner = isOwner(ctx, req);
      const comments = [];
      for (const id of idsOf(notes).filter((x) => x.startsWith(`${tagOf(target)}-`)).sort()) {
        const comment = saved(notes, id);
        if (comment && comment.target === target && (owner || !comment.hidden)) comments.push(shown(id, comment, user, owner));
      }
      json(res, { target, signedIn: !!user, comments }, 200, guard.PRIVATE);
    }),

    'POST /api/comments/add': guard.answer(json, async (req, res) => {
      guard.limit(`add|${guard.clientKey(req)}`, 20, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = userFor(ctx, req);
      if (!user || !user.id) throw guard.fail(401, 'Sign in to comment');
      guard.limit(`add|u|${user.id}`, 10, 60 * 1000);
      const target = targetOf(body.target);
      if (!target) throw guard.fail(400, 'Say what the comment is about');
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) throw guard.fail(400, 'Write something first');
      if (text.length > MAX_TEXT) throw guard.fail(400, `Keep it under ${MAX_TEXT} characters`);
      const id = newId(target);
      const comment = {
        target,
        userId: user.id,
        name: String(user.name || '').trim().slice(0, 80) || 'Someone',
        text,
        at: new Date().toISOString(),
      };
      notes.write(id, comment);
      // Over a cap, the oldest go: in every thread first, then in all (overCaps).
      for (const old of overCaps(idsOf(notes))) notes.remove(old);
      json(res, { comment: shown(id, comment, user, false) }, 201, guard.PRIVATE);
    }),

    'POST /api/comments/hide': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, 1024);
      const id = typeof body.id === 'string' ? body.id : '';
      // Only this comment's own file is read and replaced. (One a cap drops in that
      // same instant comes back as the oldest, and goes again with the next add.)
      const comment = ID.test(id) ? notes.read(id) : null;
      if (!comment || typeof comment !== 'object') throw guard.fail(404, 'That comment is gone');
      const hidden = body.hidden !== false;
      if (hidden) comment.hidden = true; else delete comment.hidden;
      notes.write(id, comment);
      json(res, { id, hidden }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes };
