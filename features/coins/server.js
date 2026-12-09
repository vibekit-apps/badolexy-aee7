// coins: every signed-in person has a wallet of in-app coins. They collect a daily
// gift, the app or the owner gives more, and coins buy the things in catalog.js.
// These are points inside the app, not money: nothing here takes a payment.
//
//   GET  /api/coins/catalog                  -> { daily, items: [{ id, name, about, price, many }] }
//   GET  /api/coins/wallet                   -> { balance, owned, daily: { amount, ready }, log }   (signed in)
//   POST /api/coins/daily                    -> { added, wallet }      once a day (UTC); 409 after
//   POST /api/coins/buy    { item }          -> { item, wallet }       409 when short, or already owned
//   POST /api/coins/grant  { userId | email, amount }  -> { userId, balance }   (owner; a minus amount takes away;
//                                                         404 when that is nobody's account)
//
// log is the wallet's last 10 changes, oldest first: [{ at, amount, reason }]. Older ones are not kept.
//
// From the app's own server code, to pay someone for doing something (it saves, so await it):
//   await require('./features/coins/server').add(user.id, 5, 'Finished a lesson');
//
// Rules the page cannot bend: a price comes only from catalog.js, a balance never
// goes below zero, and a wallet changes only for the account whose session asked
// (or by the owner's grant). Who is asking comes from the app's accounts: the
// sign-in feature's (ctx.userFor), else the starter's lib/auth.js; with neither,
// the catalog still answers and a wallet answers 401.
//
// Saved one file per wallet (guard.records), so a save never rewrites anyone else's:
//   lib/data/coins/<hash of the account id>.json   { userId, balance, owned, daily, log }
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

const MAX_BALANCE = 1e9;      // the most one wallet holds
const MAX_GRANT = 1e6;        // the most one grant or add() moves
const MAX_WALLETS = 5000;     // wallets kept; past it a NEW account's first coins are refused (two in the same instant can pass it by one)
const MAX_LOG = 10;           // lines of history kept per wallet
const MAX_ITEMS = 100;
const MAX_BODY = 1024;
const ITEM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const USER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,79}$/; // an account id

// The starter's own accounts, if it still has them. Resolved once, here. Gone or
// rewritten is fine: wallets then need the sign-in feature, or answer 401.
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] coins: lib/auth.js did not load, wallets answer 401:', err && err.message);
}

/** The signed-in user for a request, or null: the sign-in feature's accounts (ctx.userFor), else the starter's. */
function userFor(ctx, req) {
  if (typeof ctx.userFor === 'function') return ctx.userFor(req);
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}

/** catalog.js, checked once at start: a line that is not a valid item is left out and named in the log. */
function loadCatalog() {
  let raw = null;
  try { raw = require('./catalog'); } catch (err) { console.error('[features] coins: catalog.js did not load, the shop is empty:', err && err.message); }
  raw = raw && typeof raw === 'object' ? raw : {};
  const daily = Number.isInteger(raw.daily) && raw.daily > 0 && raw.daily <= MAX_GRANT ? raw.daily : 0;
  const items = [];
  const seen = new Set();
  for (const it of Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS) : []) {
    const ok = it && typeof it === 'object' && ITEM_ID.test(it.id) && !seen.has(it.id)
      && typeof it.name === 'string' && it.name.trim() && Number.isInteger(it.price) && it.price >= 1 && it.price <= MAX_GRANT;
    if (!ok) { console.error('[features] coins: catalog.js has an item that cannot be sold (left out):', JSON.stringify(it && it.id)); continue; }
    seen.add(it.id);
    items.push({ id: it.id, name: it.name.trim().slice(0, 60), about: typeof it.about === 'string' ? it.about.trim().slice(0, 120) : '', price: it.price, many: it.many === true });
  }
  return { daily, items };
}
const catalog = loadCatalog();

let store = null;   // set by routes(ctx): add() below saves through the same store
let wallets = null; // guard.records(store, 'coins')
const today = () => new Date().toISOString().slice(0, 10);
/** A wallet's file name. An account id can hold ".", ":" and "@", which a file name here cannot. */
const fileOf = (userId) => crypto.createHash('sha256').update(userId).digest('hex');

/** A saved wallet (or nothing) with every field made safe: a hand-edited file cannot break a balance. */
function walletOf(saved) {
  const w = saved && typeof saved === 'object' ? saved : {};
  const owned = {};
  if (w.owned && typeof w.owned === 'object') {
    for (const id of Object.keys(w.owned)) if (ITEM_ID.test(id) && Number.isInteger(w.owned[id]) && w.owned[id] > 0) owned[id] = w.owned[id];
  }
  return {
    balance: Number.isInteger(w.balance) && w.balance > 0 ? Math.min(w.balance, MAX_BALANCE) : 0,
    owned,
    daily: typeof w.daily === 'string' ? w.daily : '',
    log: Array.isArray(w.log) ? w.log.filter((l) => l && typeof l === 'object').slice(-MAX_LOG) : [],
  };
}

/** What the page gets for a wallet. */
const shown = (w) => ({
  balance: w.balance,
  owned: w.owned,
  daily: { amount: catalog.daily, ready: catalog.daily > 0 && w.daily !== today() },
  log: w.log,
});

/**
 * Read one wallet, let `change(wallet)` alter it, save. There is no await between
 * the read and the save, so two requests here cannot both spend the same coins,
 * and each wallet is its own file, so a save never undoes a purchase or a gift in
 * anyone else's. `change` throws to refuse. With `create` false, an account that
 * has no wallet yet is refused instead of given one.
 *
 * One window is left, the same one every saved file in this starter has: during a
 * deploy two copies of the app run for a moment, and two changes to the SAME
 * wallet in the same instant, one on each copy, both read it and the later save
 * wins. Nothing more is built for it.
 */
function update(userId, change, create = true) {
  const id = String(userId || '');
  if (!USER_ID.test(id)) throw guard.fail(400, 'No such account');
  const name = fileOf(id);
  const saved = wallets.read(name);
  if (!saved) {
    if (!create) throw guard.fail(404, 'No such account');
    if (wallets.names().length >= MAX_WALLETS) throw guard.fail(409, 'There is no room for another wallet');
  }
  const w = walletOf(saved);
  change(w);
  w.log = w.log.slice(-MAX_LOG);
  wallets.write(name, { userId: id, ...w });
  return w;
}

/** Move `amount` (plus or minus) and note why. Refuses to go below zero unless `floor` is set (then it stops at zero). */
function move(w, amount, reason, floor = false) {
  let next = w.balance + amount;
  if (next < 0) {
    if (!floor) throw guard.fail(409, 'Not enough coins');
    next = 0;
  }
  next = Math.min(next, MAX_BALANCE);
  const moved = next - w.balance;
  w.balance = next;
  if (moved !== 0) w.log.push({ at: new Date().toISOString(), amount: moved, reason: String(reason || '').slice(0, 80) });
  return moved;
}

const wholeAmount = (value) => (Number.isInteger(value) && value !== 0 && Math.abs(value) <= MAX_GRANT ? value : null);

/**
 * Give (or, with a minus amount, take) coins from the app's own server code.
 * A promise of the new balance. It rejects when the feature is off, the amount is
 * not a whole number, or taking would go below zero. The id is the app's own word
 * (the signed-in user it just looked up), so a first wallet is made for it.
 */
async function add(userId, amount, reason) {
  if (!store) throw new Error('coins is switched off (features/flags.json)');
  const n = wholeAmount(amount);
  if (n === null) throw guard.fail(400, 'Give a whole number of coins');
  return update(userId, (w) => { move(w, n, reason || (n > 0 ? 'Earned' : 'Spent')); }).balance;
}

function routes(ctx) {
  const { json, ownerOnly } = ctx;
  store = ctx.store;
  wallets = guard.records(store, 'coins');
  const signedIn = (req) => {
    const user = userFor(ctx, req);
    if (!user || !user.id) throw guard.fail(401, 'Sign in to use coins');
    return user;
  };
  return {
    'GET /api/coins/catalog': (req, res) => json(res, catalog),

    'GET /api/coins/wallet': guard.answer(json, (req, res) => {
      const user = signedIn(req);
      json(res, shown(walletOf(wallets.read(fileOf(String(user.id))))), 200, guard.PRIVATE);
    }),

    'POST /api/coins/daily': guard.answer(json, async (req, res) => {
      req.resume(); // no body is read
      guard.limit(`daily|${guard.clientKey(req)}`, 10, 60 * 1000);
      const user = signedIn(req);
      if (!catalog.daily) throw guard.fail(409, 'There is no daily gift');
      const day = today();
      let added = 0;
      const w = update(user.id, (wallet) => {
        if (wallet.daily === day) throw guard.fail(409, 'You already collected today. Come back tomorrow.');
        wallet.daily = day;
        added = move(wallet, catalog.daily, 'Daily gift');
      });
      json(res, { added, wallet: shown(w) }, 200, guard.PRIVATE);
    }),

    'POST /api/coins/buy': guard.answer(json, async (req, res) => {
      guard.limit(`buy|${guard.clientKey(req)}`, 30, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const user = signedIn(req);
      const item = catalog.items.find((it) => it.id === body.item);
      if (!item) throw guard.fail(404, 'That is not for sale');
      const w = update(user.id, (wallet) => {
        const have = wallet.owned[item.id] || 0;
        if (have && !item.many) throw guard.fail(409, 'You already have this');
        move(wallet, -item.price, `Bought: ${item.name}`);
        wallet.owned[item.id] = have + 1;
      });
      json(res, { item: item.id, wallet: shown(w) }, 200, guard.PRIVATE);
    }),

    'POST /api/coins/grant': ownerOnly(guard.answer(json, async (req, res) => {
      const body = await guard.readSmall(req, MAX_BODY);
      const amount = wholeAmount(body.amount);
      if (amount === null) throw guard.fail(400, 'Give a whole number of coins');
      // A grant goes to a real account only: one of the starter's accounts (by email
      // or by id), or an id that already has a wallet. Any other id is a mistyped
      // one, and is refused rather than given a wallet nobody can open. The account
      // is looked for in the whole account file lib/auth.js saves ('users'), not in
      // its accounts() list, which stops at the newest 500.
      const account = (match) => {
        const all = libAuth ? store.read('users', []) : [];
        return Array.isArray(all) ? all.find((u) => u && typeof u === 'object' && match(u)) : undefined;
      };
      let userId = typeof body.userId === 'string' ? body.userId.trim() : '';
      let known = false;
      if (!userId && typeof body.email === 'string') {
        const email = body.email.trim().toLowerCase();
        const match = account((u) => String(u.email || '').toLowerCase() === email);
        if (!match) throw guard.fail(404, 'No such account');
        userId = String(match.id);
        known = true;
      } else if (USER_ID.test(userId) && !wallets.read(fileOf(userId))) {
        known = Boolean(account((u) => u.id === userId));
      }
      const w = update(userId, (wallet) => { move(wallet, amount, amount > 0 ? 'From the owner' : 'Taken by the owner', true); }, known);
      json(res, { userId, balance: w.balance }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes, add };
