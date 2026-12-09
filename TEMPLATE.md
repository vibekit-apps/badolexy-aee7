# Template: Mobile

An installable, online phone app. Zero dependencies, so it boots with no `npm install`.
The plumbing (server, store, tab bar, install, safe areas) is reusable. The three
tabs hold a WORKING example: a saved list (Home), an add form (Add) and an
optional sign-in (You), already wired to `/api/items` and `/api/auth/*`. Turn 1:
replace that example with the approved core flow, working end to end (screen,
route, `lib/store.js`, reload), with loading, empty and error states. Reuse its
pieces (`api()`, `toast()`, `sheet()`, the component classes) rather than
rewriting them. Turn 1 also makes it theirs: the real name in `<title>` and
`#app-name` (the platform names the app from `<title>`), every word in their
language, no sample text or dead control, and a look for the idea (below).
Sign-in is real, not a mock: keep it if the app has accounts, delete it (see "Sign-in" below) if it does not. A signed-in user already has a
real profile (photo, name, bio) on the You tab: extend it, never a fake one.
Home has Export CSV and Import CSV (`public/items.js`, in the page over the
list's own GET and POST routes): for "export", "back up" or "open it in a sheet",
point the columns at the real fields instead of adding a server route.

## What's already built and wired (do NOT rebuild it)

```
server.js          zero-dep HTTP server: static files + JSON API + /health
lib/store.js       durable JSON storage, atomic writes (temp file + rename)
lib/owner.js       the app's owner signs in through VibeKit; ownerOnly() in server.js uses it
lib/auth.js        accounts for the app's users (same module as the Expo starter)
lib/items.js       the example list: rows scoped to the signed-in user or the owner
lib/profile.js     a signed-in user's own name, bio and photo (/api/profile)
public/index.html  app bar + 3 tab screens + bottom tab bar
public/styles.css  design tokens (dark + [data-theme=light]), component classes, the font
public/app.js      tabs, install prompt, service worker, and api() / toast() / sheet()
public/items.js    the Home list and the Add form (the example; replace it)
public/auth.js     the You tab: sign in / create account / sign out (optional)
public/profile.js  the You tab's profile card: photo, name, bio (needs auth.js)
public/manage.js   the owner's Manage card on the You tab: block an account, hide a post
public/sw.js       network-first; shows a retry page when offline (read the warning below)
public/shrink-photo.js  shrinkPhoto(file): a photo small enough to upload; use it on every photo
```

- **This app installs to the home screen, and you do NOT wire that up.** The
  platform injects the manifest, the app icon, `theme-color` and the
  `apple-mobile-web-app-*` tags at the proxy, built from this app's real name
  with its own generated icon. **Never add a `<link rel="manifest">` or a
  `manifest.json`**: the platform steps aside the moment a page declares one,
  so a static manifest would put a placeholder name and icon on every install.
  Renaming the app is enough; the home-screen label follows.
- **NEVER make the service worker cache pages, CSS, JS or API responses.** The app
  redeploys on every change, and a caching worker would serve the old build. `public/sw.js` is deliberately
  network-only, with a small built-in "you're offline, retry" page. The app needs
  a connection; call it installable and online, never "works offline", unless the
  request explicitly asks for offline data. A
  non-English app translates `sw.js`, `vk-owner.html`, the owner messages in
  `server.js`, every visible word in `index.html` and `public/*.js` (`manage.js`
  too), and the messages in `lib/items.js`, `lib/auth.js` and `lib/profile.js`.
- **Add screens as `<section class="screen">` plus a `.tab` button** with a
  matching `data-screen`. `app.js` wires them automatically, no router
  to touch. Three tabs is a start: rename them for the app.
- **Keep navigation in the bottom tab bar**, never a hamburger or a top nav.
- **No dependencies, no `npm install`.** Keep it that way unless the app
  genuinely needs a package; each one costs an install on every build.
- **Add API routes to the `routes` table in `server.js`**. The starter's own
  `/api/items` (`lib/items.js`) is the model: it picks the fields it expects,
  caps their length, scopes every row to its owner and answers with
  `Cache-Control: private, no-store`. Mirror it, and do not hand back raw store
  rows (they carry the `scope`). Working read/write example:
  ```js
  // store (lib/store.js) is already required at the top of server.js
  'GET /api/notes':  (req, res) => json(res, store.read('notes')),   // only for data that is meant to be public
  'POST /api/notes': async (req, res) => {
    const { title } = await readBody(req);   // pick and validate the fields you expect
    const item = { title: String(title || '').slice(0, 200), id: require('crypto').randomUUID() };
    json(res, store.write('notes', [...store.read('notes'), item]), 201);
  },
  ```
  Routes match the exact path (no `/:id`), so delete with `?id=`. Files survive
  redeploys; Postgres is only for real SQL or many thousands of rows.
- **Who can read the data is a decision, and the default is "only the person it
  belongs to".** `lib/items.js` gives each signed-in user their own rows and the
  owner theirs; nobody else gets any. Opening a list to everyone is something to
  choose for a public directory or a menu, not a default.
- **The owner moderates from the You tab** (`public/manage.js`, the
  `/api/owner/accounts` and `/api/owner/items` routes in `server.js`): block an
  account (its sessions end, sign-in refused until unblocked) or hide a row (out
  of every list, its author's too). "Let me ban users", "remove posts", "block
  spammers": extend this card, keep it `ownerOnly`, never a second sign-in. Rows
  are private to their author until you set `SHARED = true` in `lib/items.js`
  (a feed, a board, comments other people see); only rows written after that
  reach the owner's Recent posts, so tell writers the owner can see and hide
  them. A shared feed you add skips hidden rows the same way `list` does.
- **What visitors leave for the owner is owner-only, even with no sign-in.**
  Bookings, orders, messages and people's names, phones and emails: wrap the
  route that lists them in `ownerOnly(...)` (example in `server.js`), never an
  open page or API. The owner's screen asks `GET /api/owner/me` and shows the
  list, or a "Sign in as owner" link to `/api/owner/start`. VibeKit confirms
  the owner and brings them back signed in: no password, no setup.
  Visitors can still send theirs (an open `POST`).
- **Persist with `lib/store.js`**, don't hand-roll `fs.writeFileSync`: a
  non-atomic write corrupts data when a container restarts mid-write.
- `/health` is the platform's. Keep it.

## Built for the home screen

People use this app from an icon on their phone, not a browser tab. That
changes three things:

- **There is no browser back button.** Installed, the app opens full screen
  with no browser bar, so every screen you add needs its own way back
  (a tab, a back arrow in the app bar, a close button on a sheet).
- **The platform shows the install hint, not you.** On an iPhone the platform
  puts an "Add to your home screen" banner over the page and explains
  Share, then Add to Home Screen. Do not build your own install banner,
  modal or instructions; the Install card in `index.html` only serves
  Android's real install prompt.
- **Say how to install it ONCE, at the first build.** One line in your reply:
  open the link in Safari, tap Share, then Add to Home Screen. After that,
  only if they ask.

## Sign-in (optional)

`lib/auth.js` and `public/auth.js` give the app's own users accounts:
`/api/auth/signup`, `/login`, `/logout`, `/me`. The page keeps a random session
token in `localStorage` and `api()` sends it as `Authorization: Bearer`; the
server stores only its hash, and passwords use scrypt. The module is the Expo
starter's, so the app keeps its accounts if it is converted to a native app. The
owner is separate: VibeKit confirms them (`/api/owner/*`), no password. To
protect a route, call `auth.userFor(req)` (null when signed out) and answer 401.

An app with no accounts: the example list is built on them, so replace the
example first. Delete `lib/items.js`, `public/items.js` (and its `<script>` tag), the
`items` require and the `/api/items` routes in `server.js`, and the Home list, CSV buttons
and Add form markup, and build the app's own screens on the
routes you add. Then delete `lib/auth.js`, `lib/profile.js`, `public/auth.js`,
`public/profile.js`, `public/manage.js`, their `<script>` lines, `#profile` and `#manage`, and the `auth` and
`profile` requires plus the `/api/auth/*`, `/api/profile` and `/api/owner/accounts`/`items` routes in the `mobile-only` regions of `server.js` (otherwise
`lib/items.js` fails at startup). The owner's screen reads `/api/owner/me`.
The example list's rows live in the `user_items` collection, not `items`: the
Expo starter's demo route serves `items` to everyone, so an app converted to
native must never find private rows there.

## Look and RTL

Colour lives only in the `styles.css` tokens: dark in `:root`, light under
`[data-theme="light"]`. Pick one for the idea with `data-theme` on `<html>` and
edit the tokens (sample values; colours the user named, exactly), never a hex
next to them. `--grad` follows `--accent` and `--accent-2`. Component classes: `.hero`,
`.section-head`, `.row` (+ `.tile`), `.field` (+ `.hint`, `.invalid`), `.btn`
(+ `.secondary`, `.quiet`, `.danger`, `.block`), `.icon-btn`, `.segmented`,
`.sheet`, `.toast`, `.empty`, `.skeleton`, `.badge`, `.avatar`, `.link`;
`data-go="<screen>"` on anything opens that tab. Helpers in `app.js`: `api(method, path, body)` (JSON, token, retries
while the app wakes, throws an Error whose message is safe to show),
`toast(message, isError)` and `sheet({ title, body, actions })`.

Write layout with logical properties (`margin-inline-start`, `padding-inline`,
`inset-inline`, `text-align: start`), never `left`/`right`, so an Arabic or
Hebrew app flips by setting `<html dir="rtl" lang="ar">` (`lang="he"` for Hebrew). The safe-area
`env(safe-area-inset-left/right)` paddings stay physical on purpose: the notch
does not flip.

## Where things go

| Adding | Put it in |
|---|---|
| A screen | a `<section class="screen">` + a `.tab` button in `public/index.html` |
| An API endpoint | the `routes` table in `server.js` |
| Saved data | `lib/store.js` via `store.read` / `store.write` |
| Styling | `public/styles.css` (tokens and component classes first) |
| The app's name/icon | `<title>` and `#app-name`; the icon and home-screen label follow the app's name |
| Shared logic | a new file in `lib/` |
| A toast, a confirm, a call to the API | `toast()`, `sheet()`, `api()` in `public/app.js` |

## Forms and back

`styles.css` has `input`, `select`, `textarea`, `label`, `.form-group`,
`.loading`, `.error` and `.empty`, all on the tokens. Fields are 16px so iOS does
not zoom on focus. A save button should show
`.loading`/disabled while it waits, and an `.error` when it fails. For a detail
screen or sheet, add a back arrow `.icon-btn` in the app bar that switches back with
`show()`; tabs don't change the URL, so reload returns to the first tab.

## Safe areas

`index.html` ships `viewport-fit=cover` and the CSS pads with
`env(safe-area-inset-*)`. Any new fixed-position element must respect those
insets or it sits under the notch or the home indicator (left and right too,
in landscape). `--bg`, `--card` and the bars all follow the
tokens in `:root`, so a light palette gets light bars.
