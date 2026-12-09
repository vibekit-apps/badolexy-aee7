// The starter's example list: who may read and write it, and the saved shape.
// Replace it with the app's own data, but keep the rule: nothing is open to
// everyone. A row belongs to ONE of
//   - a signed-in app user (Authorization: Bearer, lib/auth.js): only their own
//     rows, never another account's, or
//   - the app's owner (signed in through VibeKit, lib/owner.js): the owner's rows.
// Anyone else gets a 401, so a visitor never reads or writes the list.
const crypto = require('crypto');
const auth = require('./auth');
const owner = require('./owner');
const store = require('./store');

// Not 'items': the Expo starter's own demo route serves that collection to everyone,
// so a converted app must never find these rows under it.
const COLLECTION = 'user_items';
const MAX_TEXT = 200;
const MAX_PER_OWNER = 500;
const MAX_RECENT = 200;
// false: each row is private to its author, so the owner's Manage card never lists
// it. Set true when other people see these rows (a feed, a board, comments): rows
// written from then on reach the owner's Recent posts to hide, older ones stay
// private. Say so where people write ("the app's owner can see and hide posts").
const SHARED = false;

const fail = (status, message) => Object.assign(new Error(message), { status });

/** Whose rows this request may touch: 'u:<user id>', 'owner', or a thrown 401/403. */
function scopeOf(req) {
  const user = auth.userFor(req);
  if (user) return `u:${user.id}`;
  // A token that was sent but is dead is an ended session, never a reason to fall back to the owner's cookie.
  if (/^Bearer\s/i.test(req.headers.authorization || '')) throw fail(401, 'Sign in again');
  if (owner.isOwner(req)) {
    // The owner's session is a cookie, so a page on another site could ride it: only this app's own pages.
    if (!owner.sameOrigin(req)) throw fail(403, 'Open the app itself to do this');
    return 'owner';
  }
  throw fail(401, 'Sign in first');
}

// What leaves the server: the fields the page uses, never the row's scope.
const present = (r) => ({ id: r.id, text: r.text, createdAt: r.createdAt });

// A row the owner hid (owner moderation, server.js) is out of every list, its author's too.
function list(req) {
  const scope = scopeOf(req);
  return store.read(COLLECTION).filter((r) => r.scope === scope && !r.hiddenAt).map(present);
}

function add(req, body) {
  const scope = scopeOf(req);
  const text = typeof (body && body.text) === 'string' ? body.text.trim() : '';
  if (!text) throw fail(400, 'Write something first');
  if (text.length > MAX_TEXT) throw fail(400, `Keep it under ${MAX_TEXT} characters`);
  const all = store.read(COLLECTION);
  if (all.filter((r) => r.scope === scope).length >= MAX_PER_OWNER) throw fail(409, 'The list is full');
  const row = { id: crypto.randomUUID(), text, createdAt: new Date().toISOString(), scope, shared: SHARED };
  store.write(COLLECTION, [row, ...all]);
  return present(row);
}

function remove(req, id) {
  const scope = scopeOf(req);
  const all = store.read(COLLECTION);
  // Another account's id and an id that does not exist look the same: a 404.
  if (!all.some((r) => r.id === id && r.scope === scope)) throw fail(404, 'Not found');
  store.write(COLLECTION, all.filter((r) => r.id !== id));
  return { ok: true };
}

// Only a row written while SHARED was on is the owner's to see or hide; a private one never is.
const moderated = (r) => r.shared === true && typeof r.scope === 'string' && r.scope.startsWith('u:');

/**
 * For the owner's moderation card only (server.js wraps it in ownerOnly): the newest
 * shared rows app users wrote, with who wrote them. Empty while SHARED is false.
 */
function recent() {
  const emails = new Map(store.read('users').map((u) => [`u:${u.id}`, u.email])); // lib/auth.js's accounts
  return store.read(COLLECTION)
    .filter(moderated)
    .slice(0, MAX_RECENT)
    .map((r) => ({ ...present(r), by: emails.get(r.scope) || '', hidden: !!r.hiddenAt }));
}

/** Hide or show one shared row (owner only). A missing or private row is a 404. */
function setHidden(id, hidden) {
  const all = store.read(COLLECTION);
  const row = all.find((r) => r.id === id && moderated(r));
  if (!row) throw fail(404, 'Not found');
  const next = { ...row, hiddenAt: hidden ? new Date().toISOString() : null };
  store.write(COLLECTION, all.map((r) => (r === row ? next : r)));
  return { ...present(next), hidden: !!next.hiddenAt };
}

module.exports = { list, add, remove, recent, setHidden };
