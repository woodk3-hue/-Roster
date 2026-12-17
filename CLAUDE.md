# Shift Roster

Single-file PWA (`index.html` + `sw.js`), hosted on GitHub Pages at
https://woodk3-hue.github.io/-Roster/ . Real people use the root copy every day.

## Test first, then release

- **New features and fixes go into `test/` first** (`test/index.html`, `test/sw.js`), not the
  root files. The test copy is served at https://woodk3-hue.github.io/-Roster/test/ and only the
  owner uses it.
- The test copy is the *same code*: `index.html` detects `/test/` in the address
  (`window.IS_TEST_BUILD`) and then keeps its saved data (localStorage keys prefixed `TEST:`),
  device backup, offline cache and Family Sync area (`roster/TEST-<PIN>`) separate from the real
  app, skips usage check-ins and shows a red TEST VERSION label. Keep it that way: never add
  code that only works in one copy.
- **Release** (only when the owner says the test version works): copy **every file in `test/`**
  to the same place at the root, byte for byte: today `test/index.html`, `test/sw.js` and
  `test/css/app.css` (the app is being split into files; the file list grows). Only
  `test/manifest.json` stays different (test name). Bump the cache number in `sw.js`
  (`PREFIX+'3'` → `'4'`, …) when cached files change.
- **Split files** (`css/`, later `js/`): load them with relative paths (`css/app.css`, never `/css/…`)
  and `?v=<APP_VERSION>`, list them in `CORE` in `sw.js`, and use plain `<script src>` (no modules: the
  `onclick=` handlers need globals). The release checks enforce the paths, `?v=`, `CORE`, the copy to
  root (when run on `index.html`) and that the app opens with no signal.
- With each release, set `APP_VERSION` (the release date), the `?v=` on every split file to match, and the `WHATS_NEW` list in `index.html` to
  what changed, in plain words. Users see an "update ready — Refresh" banner (the new `sw.js` triggers
  it) and then the What's new card once. For a release without the banner, set `QUIET_UPDATE=true` in
  `index.html` (set it back to `false` for the next release that should show it).
- Validate before pushing: `node --check sw.js`, load the page in headless Chromium
  (`/opt/pw-browsers/chromium`) and check there are no page errors.
- **Run the automatic tests** before every release and after any change:
  `NODE_PATH=/opt/node22/lib/node_modules node tests/run-all.js` (all tests plus the pay maths checks for
  both copies; `node tests/run-all.js messages` runs one file). GitHub runs the same on every pull request
  and push to `main` (`.github/workflows/tests.yml`): don't merge or release while it shows a red ✗.
  When you add or change a feature, add or update its test in `tests/*.test.js` (helpers in `tests/lib.js`:
  pretend Firebase, notifications and sender, and `/live/` to run the test copy's code as the real app).
- **Run the release checks** before every release (and after any change to pay, cycle, CBO, leave,
  claims or rules): `NODE_PATH=/opt/node22/lib/node_modules node checks/run-checks.js` (checks
  `test/index.html`; add `index.html` to check the live copy). It compares the maths with
  `checks/expected.json`. If a check fails, find out why before releasing. Only run it with
  `--update` after a change to the maths the owner asked for, and say what changed.

## Hosting

- The app is also at **https://myshiftroster.app** (Cloudflare Pages, built from `main`; test copy at
  `/test/`). People are moving there from the GitHub address with the Dashboard move card
  (`MOVE_PHASE` in `index.html`). Every merge to `main` updates both addresses.

## Notifications (live since 2026-12-10)

- Optional phone notifications (web push): replies to messages, Family Sync events and shift changes,
  and timed reminders (swap emails, claims, and event reminders set on each event). Sent by
  `functions/api/notify.js` (Cloudflare Pages
  Function). Its private key is the Cloudflare secret `VAPID_PRIVATE_KEY`, never in the code.
- Timed reminders are stored in the Cloudflare KV namespace `shiftroster-reminders`, bound to the Pages
  project as `REMINDERS`. `.github/workflows/reminders.yml` calls the sender every 15 minutes.
  As a backup, the app nudges the sender (`{"kind":"due","nudge":true}`) when opened; the sender runs
  nudges at most once every 9 minutes (KV key `meta:last_due`) to stay inside KV's free limits.
- `PUSH_LIVE` in `index.html` must stay `true`; `sw.js` holds the push handlers and uses `badge-96.png`.
- Settings → About, privacy & disclaimer lists what is stored where. Keep it accurate when adding
  anything that stores data online.
