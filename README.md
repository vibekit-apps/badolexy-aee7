# Mobile Starter

An installable, online phone app: PWA shell, bottom tab bar, JSON API, and durable
storage. No framework, no build step, no `npm install`.

## What's inside

```
mobile/
  server.js             # static files from public/ + JSON API + /health
  lib/store.js          # atomic JSON storage (temp file + rename)
  lib/auth.js           # accounts for the app's users (optional)
  lib/items.js          # the example list, scoped to the signed-in user or owner
  public/index.html     # app bar, three tab screens, bottom tab bar
  public/styles.css     # tokens (dark + light), components, RTL-safe, safe areas
  public/fonts/         # Manrope, the app font, self-hosted (OFL licence beside it)
  public/app.js         # tabs, install prompt, SW, api() / toast() / sheet()
  public/items.js       # the example list and add form
  public/auth.js        # sign in / create account / sign out
  public/sw.js          # network-only, shows a retry page when offline
```

## Run it

```
npm start          # http://localhost:3000
```

## Add it to your home screen

- **iPhone**: Share, then "Add to Home Screen".
- **Android/Chrome**: an Install button appears in the app.

It then opens full screen with its own icon, no browser chrome.

The manifest and the app icon are added by the platform from your app's name,
so there is no `manifest.json` in here to edit. Rename the app and the
home-screen label follows. (Running locally there is no manifest, which is
expected.)

## Add a screen

Add a `<section class="screen" id="screen-stats">` to `index.html` and a tab
button with `data-screen="stats"`. That is it, `app.js` picks it up.

## Add an API route

Add to the `routes` table in `server.js`:

See `'GET /api/items'` in `server.js` and `lib/items.js` for the model: it
scopes rows to who asks. Data that is meant to be public can use the plain form:

```js
// store (lib/store.js) is already required at the top of server.js
'GET /api/menu': (req, res) => json(res, store.read('menu')),
```

## A note on the service worker

`public/sw.js` deliberately caches nothing. This app redeploys on every change,
and a caching worker would show you the previous version of your own app.
Network always wins. With no connection it shows a small "you are offline, try
again" page; the app itself needs to be online.
