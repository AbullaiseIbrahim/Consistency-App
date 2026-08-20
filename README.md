# Consistency

A habit tracker + journal. Works fully offline, local-only, no account
needed — and optionally syncs across your devices if you sign in with
Google, once you've set up a (free) Firebase project.

## Deploy (Firebase Hosting — required for Google sign-in to work)

Google sign-in uses a full-page redirect through Firebase's auth domain
(`consistency-app-23211.firebaseapp.com`). If the app is hosted somewhere
else (like Netlify), that's a redirect across two different domains, and
Safari's cross-site tracking protection blocks the storage Firebase needs
to carry the sign-in across that hop — sign-in silently fails, every time,
on real iPhones included. Hosting the app on Firebase itself puts the app
and the auth domain on the same site, so there's nothing left to block.

**One-time setup, in a terminal:**
```
npm install -g firebase-tools
firebase login
```
`firebase login` opens a browser window for you to approve access to your
Google account — normal OAuth, nothing unusual.

**Every deploy, from inside this folder:**
```
firebase deploy
```
That single command publishes the app *and* the Firestore security rules
together (both are already configured in `firebase.json`/`firestore.rules`
in this folder) — no more separately pasting rules into the console. It'll
print your live URL, something like:
```
https://consistency-app-23211.web.app
```
That becomes your app's permanent address. It's automatically on Firebase's
authorized-domains list already, so unlike Netlify there's no manual
"add this domain" step for sign-in to work.

If you'd rather keep the app on Netlify too (e.g. for a nicer custom
domain later, or if you want local-only use without ever touching
Firebase), that still works exactly as before — just be aware Google
sign-in specifically won't complete there for the reason above.

## Add to your iPhone home screen

1. Open your Firebase Hosting URL in **Safari** (must be Safari, not Chrome).
2. Tap the Share icon (square with an arrow) in the toolbar.
3. Tap "Add to Home Screen", then "Add".
4. Launch it from the home screen icon — it opens full-screen, no browser
   chrome, and works offline after the first load.

## Does this need a backend?

Not to use it — habits, logs, and journal entries all live in this
browser's `localStorage` by default, and the service worker (`sw.js`)
caches the app shell so it keeps working with no signal.

If you want your data to follow you across devices or survive losing your
phone, that's what the optional Google sign-in + Firebase sync (below) is
for. It's opt-in: nobody is required to sign in, and until you configure a
Firebase project, the sign-in button just shows a note that sync isn't set
up yet — everything else works exactly as before.

## Setting up sync (optional)

Already done for this project (`consistency-app-23211`):
- Web app registered, config copied into `firebase-config.js`.
- Google sign-in enabled under Authentication → Sign-in method.
- Firestore database created, rules deploy automatically from
  `firestore.rules` via `firebase deploy`.

For reference, the rules that scope each person to only their own data:
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /consistencyApp/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

Once deployed on Firebase Hosting, a "Sign in with Google" link appears
next to the app title. Signing in on a second device with the same Google
account pulls down whatever's already synced; signing out just stops
syncing and leaves local data alone.

**A couple of things worth knowing:**
- Firebase web config values (the six fields in `firebase-config.js`)
  aren't secrets — they're meant to sit in client-side code. What actually
  protects your data is the Firestore security rule above, plus Google
  sign-in.
- `signInWithRedirect` (not a popup) is used deliberately — popups are
  even less reliable inside an installed home-screen web app on iOS.
- Firestore has its own offline queue, so edits made while offline still
  sync once you're back online, on top of the local-only fallback this
  app already has.

## File map

- `index.html` — app shell + PWA meta tags
- `styles.css` — design tokens (colors, type) and shared component styles
- `app.js` — all app logic: state, localStorage persistence, rendering, and
  the sign-in/sync UI
- `firebase-config.js` — this project's web config
- `firebase-sync.js` — the only file that talks to Firebase; dispatches
  `consistency-auth-changed` / `consistency-sync-error` events that app.js
  listens for
- `firestore.rules` — security rules, deployed automatically by
  `firebase deploy`
- `firebase.json` / `.firebaserc` — Firebase Hosting + project config
- `sw.js` — offline caching service worker
- `manifest.webmanifest` — PWA install metadata
- `icons/` — home screen icons (192, 512, 180 apple, 512 maskable)
- `fonts/` — self-hosted Archivo font files (no external font requests)
- `tests/` — dev-only unit test suite (see Tests below); `package.json` at
  the root exists only to run these, the shipped app itself has no
  dependencies or build step

## Tests

A jsdom-based test suite covers the actual behavior — habit CRUD, the
three-state day cycle (unlogged/done/not done), streak and percentage math,
journal entries, the "yesterday you missed" banner, theming, scroll
position, sign-in/out (mocked), and XSS-safety of user-entered text —
by booting a real copy of the app and clicking/typing through it the same
way a person would, then checking what got rendered and persisted.

```
npm install   # one-time, needs jsdom
npm test
```

This is dev-only tooling: `package.json`, `node_modules/`, and `tests/`
are excluded from `firebase deploy` (see `firebase.json`) and never ship.

## Customizing

- Change the accent color: edit `--color-accent` in `styles.css`.
- Change journal prompts: edit the `PROMPTS` array in `app.js`.
- Change the habit grid width: edit `GRID_DAYS` in `app.js` (default 70
  days ≈ 10 weeks).

## After any update: bump the service worker cache

`sw.js` caches the app shell aggressively for offline use, which means
redeploying alone isn't enough for people to see changes — bump the
`CACHE` version string at the top of `sw.js` (e.g. `consistency-v9` →
`consistency-v10`) with every deploy that changes app files, then
redeploy. On the phone, fully close the app (swipe it away, don't just
background it) and reopen for the update to take effect. `sw.js` and
`manifest.webmanifest` are also set to never be CDN/browser-cached
(see `firebase.json`), so this is the only manual step left.
