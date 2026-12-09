// team: every account has a role, the owner sees who joined, and (when APPROVAL is
// on) a new account waits until someone lets it in.
// (The page side: features/team/client.js.)
//
// The two settings are right below this comment: ROLES and APPROVAL.
//
// In a route the app writes, one line says who may use it:
//
//   const team = require('./features/team/server');
//   'GET /api/rota': (req, res) => {
//     const who = team.need(req, 'staff');    // signed in, let in, and staff
//     json(res, rotaFor(who.id));
//   },
//
//   team.need(req)                  anyone signed in and let in (any role)
//   team.need(req, 'staff', 'coach')   one of these roles
//   team.member(req)                { id, email, name, role, pending, manager }, or null when
//                                   nobody is signed in; it never refuses, the route decides
//
// When the person may not, need() throws and the server answers for the route:
// 401 "Sign in first", 403 "Waiting for approval", 403 "Not for your role". The
// owner is not a role: an owner-only route stays wrapped in ownerOnly. With the
// flag off these routes are gone and need() throws, so take the line out of the
// app's routes with it; the require itself is always safe and never stops the
// app from starting.
//
//   GET  /api/team/me                -> { role, pending, manager, roles }          (signed in)
//   POST /api/team/join { invite }   -> { role, pending, manager, roles }          (signed in)
//   GET  /api/team/accounts          -> { accounts, roles, approval, owner }       (owner or a manager)
//   POST /api/team/account { id, role?, approved?: true, blocked?, manager? }  -> { account }
//                                       (owner or a manager; `blocked` and `manager` are the owner's alone)
//   GET  /api/team/invites           -> { invites: [{ code, role, approve, at, used }] }   (owner)
//   POST /api/team/invites { role, approve }  -> { invite }                        (owner)
//   POST /api/team/invites/remove { code }    -> { ok: true }                      (owner)
//
// An account in the list is { id, email, name, createdAt, blocked, role, pending,
// manager }, pending first, then newest. Blocking goes through lib/auth.js
// (setBlocked), the same block as the Manage card's, and only the owner blocks. A
// manager is an account the owner trusts to approve and set roles; a manager can
// never change another manager, and only the owner names one.
//
// An invite is a code the owner hands out (the page makes it a link, /?invite=<code>).
// Whoever signs in and sends it gets the invite's role, and is let in at once if
// the owner chose that. It works for 14 days, for as many people as use it, until
// the owner removes it; MAX_INVITES work at one time. It never takes a role away:
// it sets the role only of an account still on the first role.
//
// Saved one file per record (guard.records), and only once something is decided:
//   lib/data/team/<hash of the account id>/<n>.json   { userId, role, approved, manager }
//   lib/data/team-slots/<i>.json                      { userId }
//   lib/data/team-invites/<n>.json                    { invites: [{ code, role, approve, at }] }
//   lib/data/team-invite-uses/<code>-<hash>.json      { at }
// The app can run as two copies on one shared disk, so nothing here is read, changed
// and written back over the other copy's save. An account, and the list of invites,
// is saved whole as its next number, <n>.json (the highest number is what holds; the
// last KEPT stay), in a file only one copy can make. When the other copy took that
// number first, the change is decided again on what it saved, so a check (is this
// account a manager? is the invite still there? do MAX_INVITES work already?) and the
// change it allowed are one step. An account's first save also takes one of the
// MAX_PEOPLE places in team-slots, made the same way, so the cap is exact: a copy
// stopped between the two leaves a place unused, never one too many. A join reads
// the invite list right before it saves the account, and a manager's change reads
// that the asker is still a manager right before it saves; each is one more file,
// so an invite removed (or a manager removed) in the moment between that read and
// that save still lets that one change through. An invite counts the people it
// changed something for with one file each in team-invite-uses, made after the save
// (a copy stopped between the two counts one short). One case is left: a copy frozen
// between reading a save and making the next, while KEPT later saves land, can still
// save, under them, so its change does not hold although its answer said it was made.
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

// The roles of this app, lowercase. The first is what a new account gets.
const ROLES = ['member', 'staff'];
// false: an account is in as soon as it signs up. true: it waits until the owner
// (or a manager) approves it. A date like '2026-01-31': only accounts made on or
// after that day wait, so the people already here are not shut out.
const APPROVAL = false;

const MAX_PEOPLE = 5000;      // records kept; past it a NEW decision is refused (the account keeps the first role)
const MAX_INVITES = 50;       // invites that work at one time
const KEPT = 20;              // numbered saves kept per account (the newest holds)
const INVITE_DAYS = 14;
const MAX_BODY = 1024;
const USER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,79}$/; // an account id
const CODE = /^[A-Za-z0-9_-]{12}$/;                     // an invite code
const REV = /^[1-9][0-9]{0,14}$/;                       // a save's number

// The starter's own accounts, if it still has them. Resolved once, here. Gone or
// rewritten is fine: roles then need the sign-in feature, and the list is empty.
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] team: lib/auth.js did not load, the account list is empty:', err && err.message);
}

let ctx = null;     // set by routes(ctx): member() and need() below read through it
let places = null;  // guard.records(store, 'team-slots')
let book = null;    // guard.records(store, 'team-invites'): the invite list's numbered saves
let uses = null;    // guard.records(store, 'team-invite-uses')

/** The signed-in user for a request, or null: the sign-in feature's accounts (ctx.userFor), else the starter's. */
function userFor(req) {
  if (typeof ctx.userFor === 'function') return ctx.userFor(req);
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

/** A record's file name. An account id can hold ".", ":" and "@", which a file name here cannot. */
const fileOf = (userId) => crypto.createHash('sha256').update(userId).digest('hex');
const since = typeof APPROVAL === 'string' ? Date.parse(APPROVAL) : NaN;
/** Whether an account nobody decided on waits for approval. */
const waits = (user) => APPROVAL === true || (!Number.isNaN(since) && !(Date.parse(user.createdAt) < since));

/** What is true of one account: its saved record (or none) with every field made safe. */
function standing(user, saved) {
  const r = saved && typeof saved === 'object' ? saved : {};
  return {
    role: ROLES.includes(r.role) ? r.role : ROLES[0],
    pending: r.approved !== true && waits(user),
    manager: r.manager === true,
  };
}

/** A folder of numbered saves: their numbers, the highest (0 when none yet) and what it holds. */
function latest(revs) {
  const nums = revs.names().filter((name) => REV.test(name)).map(Number);
  const n = nums.length ? Math.max(...nums) : 0;
  return { nums, n, saved: n ? revs.read(String(n)) : null };
}

/**
 * Save the next number in a folder of numbered saves (the top of this file says how).
 * decide(saved) gets the highest save (null when none yet) and returns what to save
 * next, null for nothing to save, or throws to refuse. first(), when given, runs before
 * a folder's first save and returns how to undo it when that save is not made.
 * -> what was saved, or null.
 */
function saveNext(revs, decide, first) {
  for (let round = 0; round < 5; round += 1) {
    const at = latest(revs);
    const next = decide(at.saved);
    if (!next) return null;
    const undo = at.n === 0 && first ? first() : null;
    let made = false;
    try {
      made = revs.create(String(at.n + 1), next);
    } finally {
      if (undo && !made) undo();
    }
    if (made) {
      for (const n of at.nums) if (n <= at.n + 1 - KEPT) revs.remove(String(n));
      return next;
    }
    // The other copy saved here first: decide again on what it saved.
  }
  throw guard.fail(503, 'That could not be saved just now. Try again.');
}

const revsOf = (user) => guard.records(ctx.store, 'team', fileOf(String(user.id)));
const recordOf = (user) => latest(revsOf(user)).saved;
const shown = (user) => ({ ...standing(user, recordOf(user)), roles: ROLES });

/** One of the MAX_PEOPLE places, for an account's first save, or a refusal when all are taken. */
function takePlace(user) {
  const taken = new Set(places.names());
  for (let i = 0; i < MAX_PEOPLE; i += 1) {
    if (!taken.has(String(i)) && places.create(String(i), { userId: String(user.id) })) return String(i);
  }
  throw guard.fail(409, 'There is no room for another record');
}

/**
 * Change one account in one step. decide(was) gets the account as it stands and returns
 * the fields to change, null for nothing to change, or throws to refuse. -> { now, changed }
 */
function change(user, decide) {
  let was = null;
  const next = saveNext(revsOf(user), (saved) => {
    was = standing(user, saved);
    const ch = decide(was);
    if (!ch) return null;
    return { userId: String(user.id), role: was.role, approved: Boolean(saved && saved.approved === true), manager: was.manager, ...ch };
  }, () => {
    const place = takePlace(user);
    return () => places.remove(place);
  });
  return { now: next ? standing(user, next) : was, changed: Boolean(next) };
}

const off = () => new Error('team is switched off (features/flags.json)');

/** Who is asking, with their role: { id, email, name, role, pending, manager }, or null when nobody is signed in. */
function member(req) {
  if (!ctx) throw off();
  const user = userFor(req);
  if (!user || !user.id) return null;
  return { id: user.id, email: user.email, name: user.name, ...standing(user, recordOf(user)) };
}

/** The same, or a refusal the server answers: 401 signed out, 403 waiting, 403 when `roles` are named and theirs is not one. */
function need(req, ...roles) {
  const who = member(req);
  if (!who) throw guard.fail(401, 'Sign in first');
  if (who.pending) throw guard.fail(403, 'Waiting for approval');
  if (roles.length && !roles.includes(who.role)) throw guard.fail(403, 'Not for your role');
  return who;
}

function routes(given) {
  const { json, ownerOnly, store, owner } = given;
  ctx = given;
  places = guard.records(store, 'team-slots');
  book = guard.records(store, 'team-invites');
  uses = guard.records(store, 'team-invite-uses');

  const isOwner = (req) => Boolean(owner && typeof owner.isOwner === 'function' && typeof owner.sameOrigin === 'function' && owner.isOwner(req) && owner.sameOrigin(req));
  const manages = (who) => Boolean(who && who.manager && !who.pending);
  /** 'owner' or 'manager' for whoever may run the list; anyone else is refused. */
  const runs = (req) => {
    if (isOwner(req)) return 'owner';
    const who = member(req);
    if (manages(who)) return 'manager';
    throw guard.fail(who ? 403 : 401, who ? 'Only the owner or a manager can see this' : 'Sign in first');
  };
  /** One account by id from the whole account file lib/auth.js saves ('users'), not its accounts() list, which stops at the newest 500. */
  const account = (id) => {
    const all = libAuth && USER_ID.test(id) ? store.read('users', []) : [];
    const found = Array.isArray(all) ? all.find((u) => u && typeof u === 'object' && u.id === id) : null;
    if (!found) throw guard.fail(404, 'No such account');
    return found;
  };
  const live = (invite) => Date.now() - Date.parse(invite.at) < INVITE_DAYS * 864e5;
  /** The invites in a saved list (expired ones too), each with a code. */
  const listOf = (saved) => (saved && Array.isArray(saved.invites) ? saved.invites.filter((x) => x && typeof x === 'object' && CODE.test(x.code)) : []);
  const inviteList = () => listOf(latest(book).saved);
  /** A use's file name starts with its invite's code (12 letters) and a dash. */
  const useOf = (code, user) => `${code}-${fileOf(String(user.id))}`;
  const codeOfUse = (name) => (name[12] === '-' ? name.slice(0, 12) : '');

  return {
    'GET /api/team/me': guard.answer(json, (req, res) => {
      const who = member(req);
      if (!who) throw guard.fail(401, 'Sign in first');
      json(res, { role: who.role, pending: who.pending, manager: who.manager, roles: ROLES }, 200, guard.PRIVATE);
    }),

    'POST /api/team/join': guard.answer(json, async (req, res) => {
      guard.limit(`join|${guard.clientKey(req)}`, 10, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = userFor(req);
      if (!user || !user.id) throw guard.fail(401, 'Sign in first');
      const code = typeof body.invite === 'string' ? body.invite.trim() : '';
      if (!CODE.test(code)) throw guard.fail(404, 'That invite no longer works');
      // The invite is read inside the change, right before each save of the account, so
      // one removed by then is refused and nothing this join would set is ever saved.
      // The change is decided on the account as saved then, so a role set meanwhile is kept.
      const done = change(user, (was) => {
        const invite = inviteList().find((x) => x.code === code);
        if (!invite || !live(invite)) throw guard.fail(404, 'That invite no longer works');
        const ch = {};
        if (was.role === ROLES[0] && ROLES.includes(invite.role) && invite.role !== was.role) ch.role = invite.role;
        if (was.pending && invite.approve === true) ch.approved = true;
        return Object.keys(ch).length ? ch : null;
      });
      // One file per person an invite changed something for: opening a link twice counts
      // once, two people at once count two, and the invite list is never rewritten by a join.
      if (done.changed) uses.create(useOf(code, user), { at: new Date().toISOString() });
      json(res, shown(user), 200, guard.PRIVATE);
    }),

    'GET /api/team/accounts': guard.answer(json, (req, res) => {
      const by = runs(req);
      const list = (libAuth && typeof libAuth.accounts === 'function' ? libAuth.accounts() : []).map((a) => ({ ...a, ...standing(a, recordOf(a)) }));
      // Pending first; within each half the order lib/auth.js gave (newest first) is kept.
      const accounts = [...list.filter((a) => a.pending), ...list.filter((a) => !a.pending)];
      json(res, { accounts, roles: ROLES, approval: APPROVAL !== false, owner: by === 'owner' }, 200, guard.PRIVATE);
    }),

    'POST /api/team/account': guard.answer(json, async (req, res) => {
      const by = runs(req);
      guard.limit(`account|${guard.clientKey(req)}`, 60, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = account(typeof body.id === 'string' ? body.id : '');
      const blocks = typeof body.blocked === 'boolean';
      // A block is saved by lib/auth.js, outside the saves here, so no check made here
      // could hold for it: only the owner blocks.
      if (blocks && by !== 'owner') throw guard.fail(403, 'Only the owner can block an account');
      if (blocks && (!libAuth || typeof libAuth.setBlocked !== 'function')) throw guard.fail(404, 'No such account');
      // Both checks are made inside the change, right before each save: a manager whose
      // sign-in ended or whom the owner removed meanwhile (the body read above can
      // take a while) is asked for again and refused, and so is a change to
      // an account the owner named a manager meanwhile on the other copy.
      const done = change(user, (was) => {
        if (by !== 'owner') runs(req);
        if (by !== 'owner' && (was.manager || body.manager !== undefined)) throw guard.fail(403, 'Only the owner can change a manager');
        const ch = {};
        if (body.role !== undefined) {
          if (!ROLES.includes(body.role)) throw guard.fail(400, 'No such role');
          if (body.role !== was.role) ch.role = body.role;
        }
        if (body.approved === true && was.pending) ch.approved = true;
        if (typeof body.manager === 'boolean' && body.manager !== was.manager) ch.manager = body.manager;
        return Object.keys(ch).length ? ch : null;
      });
      const blocked = blocks ? libAuth.setBlocked(user.id, body.blocked).blocked : undefined;
      json(res, { account: { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt, ...(blocked === undefined ? {} : { blocked }), ...done.now } }, 200, guard.PRIVATE);
    }),

    'GET /api/team/invites': ownerOnly(guard.answer(json, (req, res) => {
      const used = new Map();
      for (const name of uses.names()) { const code = codeOfUse(name); used.set(code, (used.get(code) || 0) + 1); }
      const list = inviteList().filter(live).map((x) => ({ code: x.code, role: x.role, approve: x.approve === true, at: x.at, used: used.get(x.code) || 0 }));
      json(res, { invites: list.sort((a, b) => (a.at < b.at ? 1 : -1)) }, 200, guard.PRIVATE);
    })),

    'POST /api/team/invites': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, MAX_BODY);
      const role = body.role === undefined ? ROLES[0] : body.role;
      if (!ROLES.includes(role)) throw guard.fail(400, 'No such role');
      // Uses are listed before the list is saved, so a use made after (its invite still
      // in the list) is never taken for one whose invite is gone.
      const marks = uses.names();
      const invite = { code: crypto.randomBytes(9).toString('base64url'), role, approve: body.approve === true, at: new Date().toISOString() };
      // Counted on the list this save replaces, so two made at once on the two copies
      // never pass the limit: the second is decided again on the first's list. Invites
      // past their 14 days leave the list here.
      saveNext(book, (saved) => {
        const kept = listOf(saved).filter(live);
        if (kept.length >= MAX_INVITES) throw guard.fail(409, 'Remove an old invite first');
        return { invites: [...kept, invite] };
      });
      const codes = new Set(inviteList().map((x) => x.code));
      for (const name of marks) if (!codes.has(codeOfUse(name))) uses.remove(name);
      json(res, { invite: { ...invite, used: 0 } }, 200, guard.PRIVATE);
    })),

    'POST /api/team/invites/remove': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, MAX_BODY);
      if (typeof body.code !== 'string' || !CODE.test(body.code)) throw guard.fail(404, 'No such invite');
      saveNext(book, (saved) => {
        const list = listOf(saved);
        return list.some((x) => x.code === body.code) ? { invites: list.filter((x) => x.code !== body.code) } : null;
      });
      for (const name of uses.names()) if (codeOfUse(name) === body.code) uses.remove(name);
      json(res, { ok: true }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes, member, need };
