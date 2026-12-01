# CLAUDE.md

See [AGENTS.md](./AGENTS.md) for project instructions.

## This fork (ChadFarrow/jumble)

This repo is ChadFarrow's fork of `CodyTseng/jumble`, for his own build of the
desktop (Electron) app on macOS. Fork-only notes live here, not in `AGENTS.md`,
so upstream merges stay clean.

- **Remotes:** `origin` = `ChadFarrow/jumble`, `upstream` = `CodyTseng/jumble`.
  The default branch is `master`.
- **Never write to `CodyTseng/jumble`** (no issue, comment, PR or review) unless
  Chad asks for that exact write.
- **Name the fork in every `gh` write:** `gh pr create -R ChadFarrow/jumble --base master`.
  Without `-R`, gh can pick the parent repo. The review gate's scripts run bare
  `gh` commands, so each clone also needs `gh repo set-default ChadFarrow/jumble`
  (see "Review gate").
- **Never push a tag.** `.github/workflows/release.yml` builds and publishes a
  release on a tag push. No release, zapstore entry or store build.
- **Chad's app is "Jumble Chad"** (`/Applications/Jumble Chad.app`), a separate
  app next to upstream's Jumble (Chad's choice, 2026-11-26). Build and install it
  with `./scripts/fork/build-mac.sh --install` (Chad must quit it first). Its
  config, `scripts/fork/electron-builder.chad.cjs`, sets appId
  `com.chadfarrow.jumble` and the name "Jumble Chad", so it has its own data
  folder (`~/Library/Application Support/Jumble Chad`) and Keychain item
  ("Jumble Chad Safe Storage"). It has no publish target, so the build has no
  `app-update.yml`, and `electron/main/update-config.ts` keeps the updater off:
  upstream releases never replace it. It is ad-hoc signed and not notarized. Its designated
  requirement is a `cdhash`, so each rebuild is a new app to the Keychain:
  on the first open after an install, macOS can ask for access to "Jumble Chad
  Safe Storage". Tell Chad to choose Always Allow (Deny leaves his saved login
  unreadable).
  Chad signs in to it himself (nsec with Jumble's password). Never touch
  upstream's `~/Library/Application Support/jumble` or its Keychain item.
- **Dev runs use `~/Library/Application Support/jumble-dev`** (`app.isPackaged === false`).
- **Start every Electron or Chrome run with `--mute-audio`.**
- **Electron 45 clipboard is async:** `clipboard.readText()`/`writeText()`/`write()`
  return Promises, and there is no `readImage()`/`writeImage()`.
- **Images ignore the mouse:** `src/components/Image` draws `<img>` with
  `pointer-events: none`, so Chromium's context-menu params never report them.
  `electron/main/context-menu.ts` finds the image under the pointer with a page
  script instead.

### Fork features

- App icon: a "C" in the Jumble "J" style (`scripts/fork/icon-chad.svg`, rendered
  to `scripts/fork/icon-chad.png`, 1024 px, with
  `qlmanage -t -s 1024 -o <dir> scripts/fork/icon-chad.svg && mv <dir>/icon-chad.svg.png scripts/fork/icon-chad.png`),
  set as `mac.icon` in
  `scripts/fork/electron-builder.chad.cjs`, so the Dock tells Jumble Chad from
  Jumble. Upstream's icon (`public/pwa-512x512.png`) is unchanged. The 16 and 32 px
  entries of the built `icon.icns` show a few yellow pixels after `iconutil`
  decoding; upstream's own release build has the same, so it comes from the tools.

- Right-click menu (`electron/main/context-menu.ts`): Copy for selected text;
  Cut/Copy/Paste/Select All and spelling suggestions in text fields; Copy Link
  for web links; Copy Image, Copy Image Address and Save Image As. An image
  under a dialog or backdrop gets no image items. Components that call
  `preventDefault()` on `contextmenu` (DM list, DM messages, like button) keep
  their own menu. In-app links are mostly `SecondaryPageLink` `<span>`s with no
  `href`, so they get no Copy Link; an `<a>` to the app's own origin would be
  copied as `https://jumble.social/...`.

- Reads skip relays that recently gave no answer (`src/lib/unreachable-relays.ts`,
  small hooks in `src/lib/managed-relay.ts` and `src/lib/smart-pool.ts`; on only
  in Electron main's `RelayManager`, store in `electron/main/unreachable-relays-store.ts`).
  A connect attempt with no open socket after 8 s (a timeout, or a REQ closed
  by its caller), while another relay completed a handshake and no network
  change came in the 10 s before or during it, marks the relay. A read to a
  marked relay then gets EOSE at once and opens no socket; the REQ stays
  registered and attaches when a later handshake to that relay lands. Failed
  attempts to a marked relay are not retried. A read (or a relay health check)
  30 s after a new mark, then 5 min after the last check, or after the online
  event, also starts one background connect; any handshake to the relay (also a
  publish) clears the mark. Publish and auth still try a marked relay. Fast
  failures (refused, HTTP 503) are not marked. The marks are in
  `unreachable-relays.json` in userData (dev: `jumble-dev`): at most 500,
  dropped after 30 days without a
  check. Delete the file (app quit) to forget them. Design:
  `docs/superpowers/specs/2026-11-26-unreachable-relays-design.md`.

- Notifications do not wait for the slowest read relay
  (`src/services/notification.service.ts`): each relay's events are merged into
  the list when that relay answers (EOSE). The loading bar and "load more" still
  wait for the last relay (or the 10 s EOSE timeout). Upstream drops these
  partial results. Each partial result is capped at 100 events and only new
  ids are added (on pull-to-refresh the client replays its whole timeline).
  When the last relay answers, upstream's no-gap rule still applies: shown rows
  older than the newest 100 can go, and load more brings them back in order.

- Remote-signer logins ignore Amber's refusals
  (`src/lib/nip46-unknown-refusal.ts`, a hook in `src/lib/nip46-pool.ts`, the key
  passed by `nostrConnection.signer.ts` and `bunker.signer.ts`). Chad's Clave and
  Amber hold the same key; Amber refuses each request from an app it does not
  know (exactly `no permission`, or `invalid secret` for a bunker connect),
  before Clave answers, and nostr-tools takes the first answer, so the QR and
  bunker:// logins failed. The request now waits for the next answer or its
  timeout (a bunker:// login 10 s, other requests 30 s). Chad uses only Clave in
  Jumble Chad (2026-11-26). Design:
  `docs/superpowers/specs/2026-11-26-nip46-skip-unknown-refusal-design.md`.

- YouTube embeds play in the desktop app also for videos with embed limits
  (`electron/main/media-server.ts`, `frame-src` in `index.html`). The shim page
  that holds the player is served from `http://localhost:<port>`, not
  `http://127.0.0.1:<port>`. YouTube refused such videos with player error 150
  ("This video is unavailable / Watch on YouTube") when the embedding page's
  host was an IP address, and played them for `localhost` (measured
  2026-11-28 with youtu.be/70yU9bb9Mok, in Electron and in Chrome; videos with
  no limits play with either host). The server still binds 127.0.0.1 and
  answers only `Host: localhost:<port>`. The web build has the same limit only
  when it is opened at an IP address, so serve it on `localhost` for tests.
  A video whose owner turned embedding off still shows "unavailable"
  everywhere.

- Pasted links lose their tracking parameters (`src/lib/tracking-params.ts`,
  one call in the `text/plain` path of
  `src/components/PostEditor/PostTextarea/ClipboardAndDropHandler.ts`), in the
  post editor and so in replies and quotes. Removed on every host: `utm_*`,
  `fbclid`, `gclid`, `dclid`, `msclkid`, `yclid`, `twclid`, `srsltid`,
  `mc_cid`, `mc_eid`, `_ga`, `_gl`, `_hsenc`, `mkt_tok`, `oly_anon_id`,
  `oly_enc_id`, `vero_id`, `rb_clickid`, `igsh`, `igshid`. Removed on one host
  (and its subdomains) only: YouTube `si`, `feature`, `pp`; Spotify `si`; X and
  Twitter `s`, `t`, `ref_src`, `ref_url` (not on `/i/redirect`); TikTok `_r`,
  `_t`; LinkedIn `trk`, `trackingId`, `refId`, `lipi`; Reddit `share_id`,
  `rdt`; Facebook `mibextid`. Each name is in the ClearURLs rules
  (github.com/ClearURLs/Rules, `data.min.json`); add only a name from such a
  list. YouTube `v`, `t`, `list` and `index` stay. The query is edited as a
  string, so the rest of the link stays byte for byte, and a paste with nothing
  to remove is not changed. A link is found with the app's `URL_REGEX`; a
  tracking parameter whose value has a character other than `A-Z a-z 0-9 - . _
  ~ % + =` stays (it is likely text typed after the link with no space). A `)`
  is left outside the link when the link has more `)` than `(`. No network
  call, no setting. Not covered: DMs
  (`DmInput`), the long-form article editor, and text dropped (not pasted)
  into the editor.

### Tests

- Unit: `npm test`. Upstream's CI also runs `npm run lint` and `npm run build`.
  `bash checks.sh` runs all three, plus the Electron typecheck, the way the
  review gate does (see "Review gate").
- Real app: `ELECTRON=true npx vite build --config vite.electron.config.ts`, then
  `node scripts/fork/e2e-context-menu.mjs`. For the built app, set
  `JUMBLE_E2E_APP="$PWD/release/chad-<version>/mac-arm64/Jumble Chad.app/Contents/MacOS/Jumble Chad"`;
  it then runs with a temporary `--user-data-dir` and checks that auto-update is
  off. A packaged run creates the "Jumble Chad Safe Storage" Keychain item. Delete
  it after a test only while `~/Library/Application Support/Jumble Chad` does
  not exist (Chad has not opened the app). Once it exists, the item holds his
  saved login: never delete it, and do not run packaged tests that could touch it. It drives the dev app with
  Playwright's `_electron`, keeps the window invisible and click-through,
  replaces `shell.openExternal` so no browser opens, and puts the clipboard back.
  `npm run build` (web) overwrites `dist/`, so rebuild the Electron renderer
  before a real-app run.
- Real app, notifications: `node scripts/fork/e2e-notifications.mjs` (renderer
  rebuilt first). It clears the jumble-dev IndexedDB, logs in
  read-only with an npub (no key: it cannot publish; it sends REQs only), holds
  back one read relay's answer for 8 s in the main process and checks that the
  first notifications show before it. Env: `JUMBLE_E2E_NPUB`,
  `JUMBLE_E2E_SLOW_RELAY` (default `wss://hist.nostr.land/`, must be one of the
  npub's read relays), `JUMBLE_E2E_SLOW_MS` (default 8000). On a cold start with
  no `unreachable-relays.json` the notification REQ comes about 10 s after the
  reload: the account's relay-list and profile requests go to `BIG_RELAY_URLS`,
  and the app waits for `wss://nos.lol/`, which gives no answer from Chad's home
  network (measured 2026-11-26), until the 10 s EOSE timeout. Once the app has
  marked nos.lol (below), it comes in about 0.3 s. Never send COUNT to Chad's
  Haven (`podtards.com`): its COUNT handling has a known CPU loop.
- Real app, unreachable relays: `node scripts/fork/e2e-unreachable-relays.mjs`
  (renderer rebuilt first). Three launches of the dev app, logged in read-only
  with an npub. Launch 1 starts with no `unreachable-relays.json` and waits until
  the app marks `JUMBLE_E2E_DEAD_RELAY` (default `wss://nos.lol/`; it must give
  no answer from the test machine). Launch 2 checks that every REQ to it gets
  EOSE in < 200 ms and is not closed, and that the notification REQ starts
  < 3 s after the reload. Launch 3 (the next morning) ages that mark by 6 h and
  seeds an aged mark on `JUMBLE_E2E_LIVE_RELAY` (default
  `wss://chadf.nostr1.com/`, a read relay of the npub that answers): the dead
  relay's re-check must run in the background and keep the mark; the live
  relay must lose its mark, and its skipped REQs must attach and receive
  events. It deletes the file at the end. Env: `JUMBLE_E2E_NPUB` (default
  ChadF), `JUMBLE_E2E_DEAD_RELAY`, `JUMBLE_E2E_LIVE_RELAY`.
- Real app, remote signer: `node scripts/fork/e2e-nostrconnect.mjs` (renderer
  rebuilt first). The script plays the signer with a throwaway key (it refuses
  `sign_event`, so the app publishes nothing; it sends only kind 24133 events)
  and logs in by the QR (it reads the `nostrconnect://` URI from the page) and by
  a `bunker://` link on `wss://relay.powr.build/`. The `-amber` scenarios add a
  second signer of the same key that refuses first with Amber's texts, and
  check that the app logged the drop; the real
  answer comes 300 ms later, or 3 s later in the `-slow` ones (Clave answers
  from a loop with a 2 s sleep).
  Env: `JUMBLE_E2E_SCENARIOS`, `JUMBLE_E2E_SCAN_DELAY_MS`. Never send a request
  to Chad's own key from a test: his Clave and Amber both answer (and Clave shows
  it to him).
- Real app, YouTube: `node scripts/fork/e2e-youtube.mjs` (renderer rebuilt
  first). It opens Chad's note with youtu.be/70yU9bb9Mok through the app's own
  player, presses play (muted) and checks state 1 (playing) with no
  "unavailable" text; then it plays a control video (`jNQXAC9IVRw`) through the
  same shim. It opens the note with a popstate to `/notes/<nevent>`: a full
  load of a deep URL breaks the relative asset paths of the Electron build.
  Env: `JUMBLE_E2E_NOTE`, `JUMBLE_E2E_VIDEO`, `JUMBLE_E2E_CONTROL_VIDEO`.
  `src/__tests__/media-server.spec.ts` pins the localhost origin and the Host
  check.
- Real app, paste: `node scripts/fork/e2e-paste-clean.mjs` (renderer rebuilt
  first). Read-only npub login; it opens the post editor and never presses
  Post. Three pastes go through the real clipboard (`webContents.paste()`,
  with `text/plain` and `text/html` as a browser copy has them); Chad's
  clipboard is saved first and put back. Four more send a paste event with a
  DataTransfer. Unit tests: `src/lib/tracking-params.spec.ts`.
- Logging in from a test: the app backs localStorage up to main
  (`renderer-state.enc` in userData, 50 ms after a change) and restores a newer
  backup on reload. So clear IndexedDB only from main
  (`clearStorageData({ storages: ['indexdb'] })`): a localStorage clear made from
  main is undone by the restore. A `localStorage.clear()` in the page removes
  keys the app needs and logs out. Overwrite `accounts` and `currentAccount`,
  then wait 500 ms before the reload. A logged-out start sends no REQ.
- On macOS a role item (`copy`, `paste` ...) sends its action to the key window,
  like Edit > Copy; `MenuItem.click()` from a script does nothing for it. The
  test window is not key (making it key would take the user's keyboard focus),
  so tests check that the role is present and enabled, and check the copy with
  `webContents.copy()`. One check opens the real native menu for 300 ms.

### Review gate

**`checks.sh` gates every agent merge** (vibe-kit skill `review-gate`, workspace
rule 7; the gate runs the copy on `master`, in the PR's worktree, so a branch
cannot weaken the checks it is judged by). It runs: Node against `.nvmrc`,
`node_modules` against the lockfile, and the `build`/`test`/`lint` script texts
that it mirrors; a sandbox self-test (a DNS lookup and an internet connect must
fail, localhost must work); `tsc -b --force` on the root `tsconfig.json` (src,
the vite configs and `electron/`; `npm run build` and the `checks` job of
upstream's CI skip `electron/`, which only `electron:build` checks, late);
`vite build` (web) into a temp folder; `vitest run` with `CI=true` and `TZ=UTC`,
which fails on any test that did not run (no skip is allowed; there were 0 on
2026-11-28) and on a tracked test file that vitest does not include;
`eslint . --max-warnings 0`; `node --check` on the tracked `*.mjs`/`*.cjs`
outside `src/` and `sh -n` on the `*.sh`; and a check that no step wrote into
the worktree. About 11 s warm and 14 s on the first run in a new worktree
(Mac mini, 2026-11-28). A new worktree needs `npm ci --ignore-scripts` first
(4 s from the npm cache), or `npm ci` for the e2e scripts. On macOS it blocks
outbound traffic and DNS with `sandbox-exec`; it unsets every `VITE_*`,
`JUMBLE_E2E_*`, signing name, token and `GIT_*`. It leaves out the desktop e2e
scripts (they open the real app and talk to relays: the builder's rule 10
test), the Electron bundle and electron-builder (they write `dist-electron/` and
`release/`), the PWA precache list, the Android build, upstream CI's desktop
jobs and `npm audit`.

- **CI: `.github/workflows/fork-checks.yml`** runs the same file on each PR to
  `master` or `ui-batch`, with no secret, a read-only token and no artifact.
  **Actions ran nothing on this fork through PR #7**: 0 runs from the fork's
  start (2026-11-26) to 2026-11-28 21:03 UTC, with Actions on, `ci.yml` and
  `release.yml` "active", and no `github-actions` check suite on `master`.
  The block was at the repo level, not in a trigger. It ended at 23:27 UTC on
  2026-11-28 with the first push that changed `.github/workflows/` (the
  review-gate branch added `fork-checks.yml`): that push started upstream's
  `ci.yml`. No earlier push touched that folder, and Chad did not enable
  Actions on the Actions tab (Chad, 2026-11-28: "i didnt enable actions"). So
  the likely cause is GitHub's fork gate (a new fork's workflows stay off), and
  the owner's first workflow change lifted it. GitHub's docs do not say so: not
  confirmed. So upstream's `ci.yml` now runs on every push and PR as well (lint,
  test, build, then Windows and Linux installers and smoke tests, with 90-day
  artifacts; the push guard waits for all of them before a self-merge), and
  `release.yml` is live for a `v*` tag push or a manual run (never push a tag;
  the fork has no secrets). Chad can turn either one off on the Actions tab:
  that is a repo setting, not a diff from upstream.
- **Once per clone: `gh repo set-default ChadFarrow/jumble`.** With no default,
  gh can pick `upstream`, and `job.mjs create` (a bare `gh repo view`) and every
  bare `gh pr …` of the skill would reach CodyTseng/jumble. Check with
  `gh repo view --json nameWithOwner`. The setting lives in `.git/config`, so
  worktrees share it. Still pass `-R ChadFarrow/jumble` to every gh write.
- **An upstream sync keeps the gate.** `checks.sh`, `fork-checks.yml` and this
  section are fork-only, so a merge of `upstream/master` keeps them (on a
  conflict in this `CLAUDE.md`, keep upstream's lines and the fork's section).
  Two things can fail the gate after a sync: an upstream change to the `build`,
  `test` or `lint` script of `package.json` (the deps step: change `MIRRORED`
  in `checks.sh` on `master` first, in its own PR), and an upstream test that
  skips or that `vitest.config.ts` does not include.
- **No deploy.** The fork ships only as Chad's local desktop build
  (`./scripts/fork/build-mac.sh --install`): no web deploy, no release, no store
  build. A merge to `master` changes nothing for Chad until he rebuilds. The
  approver treats the build config as deploy config (its escalate list):
  `electron-builder.config.cjs`, `scripts/fork/electron-builder.chad.cjs`,
  `scripts/fork/build-mac.sh`, `build/` (the macOS entitlements), `vite*.ts`,
  `tsconfig*.json`, `index.html` (the CSP), `package.json`, `.npmrc` and
  `.github/workflows/`. The route flags only `vite.config.ts` and
  `.github/workflows/` as `deploy`; the block below sends the rest to security.

`route.mjs` reads this block from `master` only, on top of vibe-kit's path-word
defaults. Those already send the signers (`NostrProvider/*`, `nip46-*`,
`native-signer.ts`, `signer-approval.ts`), nsec and key paths (`nsec.signer.ts`,
`*Key*`, `secrets-store.ts`, `store-crypto.ts`, `password-crypto.ts`,
`crypto*.ts`), zaps and Lightning (`*zap*`, `*lightning*`, `*wallet*`,
`*invoice*`), `*proxy*`, `*fetch*`, `*upload*`, `*auth*`, `*login*`,
`package.json`, `vite.config.ts` and `.github/workflows/` to reviewer-security,
and every `.tsx`, `.css`, `.html` and image, and each file under `components/`,
`pages/` and `layouts/`, to ui and ux. The block adds what those words miss (the
router run over `git ls-files` on 2026-11-28): all of `electron/` (main process,
IPC, preload, the media server with its Host check and the YouTube shim, the
renderer-state backup, the relay manager, the updater switch), `index.html`
(the CSP), the other build and gate config, the service worker and
`.well-known`, `src/constants.ts` (the service and relay URLs), the account and
storage code (`AccountManager/`, `account.ts`, the native and Electron
localStorage backup, `electron-unlock.tsx`, `local-storage`, `indexed-db`, DMs
and gift wraps, Pomegranate key shards), `EmbeddedLNInvoice.tsx` (the word split
gives `lninvoice`), donations, Rizful and Jumble's transaction API, the relay
pool (`managed-relay`, `smart-pool`, `electron-pool`, `unreachable-relays` and
the relay helpers), and the services that fetch (`client`, `web`, `blossom*`,
`relay-info`, translation, gif, trust score). The i18n locales go to ux (copy).
`ZapProvider.tsx` and `MediaUploadServiceProvider.tsx` render only their
context, so they are out of ui: a change there merges to `master`, not to
`ui-batch`.

```review-routes
{
  "security": [
    "electron/**",
    "index.html",
    "vite.shared.ts", "vite.*.config.ts", "vitest.config.ts", "tsconfig*.json",
    "electron-builder.config.cjs", "build/**", "scripts/fork/*.{sh,cjs,mjs}",
    ".npmrc", ".gitignore", "eslint.config.js", "checks.sh",
    "public/notification-sw.js", "public/.well-known/**",
    "src/constants.ts",
    "src/components/AccountManager/**",
    "src/lib/{account,post-account,native-storage,native-local-storage,electron-local-storage}.ts",
    "src/lib/electron-unlock.tsx",
    "src/services/new-account-setup.ts",
    "src/services/{local-storage,indexed-db,dm,nip17-gift-wrap,pomegranate}.service.ts",
    "src/lib/pomegranate{,-browser-page}.ts",
    "src/components/DmMessageList/**",
    "src/components/Embedded/EmbeddedLNInvoice.tsx",
    "src/components/Donation/**",
    "src/pages/secondary/RizfulPage/**",
    "src/services/transaction.service.ts",
    "src/components/PostEditor/Uploader.tsx",
    "src/lib/{managed-relay,smart-pool,electron-pool,relay-pool-lifecycle,unreachable-relays,relay,relay-subscription,relay-publication,url,nip05,youtube,native-image,save-image}.ts",
    "src/services/{client,web,blossom,blossom-cache,relay-info,translation,libre-translate,klipy,gif,fayan}.service.ts",
    "src/hooks/{useBlossomUrl,useImageSave}.ts"
  ],
  "ux": ["src/i18n/**"],
  "notUi": ["src/providers/ZapProvider.tsx", "src/providers/MediaUploadServiceProvider.tsx"]
}
```

**Hot spots: places this fork broke before.** A diff that touches one keeps its
pin, or adds one where there is none.
- A read that waits for a relay that never answers: b72726e (notifications
  waited for the slowest read relay, up to the 10 s EOSE timeout), then 023aebb
  (each read to `nos.lol` waited 10 s). Pins:
  `src/services/notification.service.spec.ts`,
  `src/lib/unreachable-relays.spec.ts`,
  `src/__tests__/unreachable-relays-store.spec.ts`; real app:
  `e2e-notifications.mjs`, `e2e-unreachable-relays.mjs`.
- nostr-tools takes the first NIP-46 answer, and a second signer of the same key
  answers first: f7fad8a (Amber's `no permission`, then, found in review, its
  `invalid secret` at connect). Pins: `src/lib/nip46-unknown-refusal.spec.ts`;
  real app: `e2e-nostrconnect.mjs`.
- The origin of the loopback media server: 8bde88f (YouTube refuses an IP host,
  player error 150). The host, the Host check and `frame-src` in `index.html`
  change together. Pins: `src/__tests__/media-server.spec.ts`; real app:
  `e2e-youtube.mjs`.
- The localStorage backup (`renderer-state.enc`) undoes a clear made outside the
  page: 023aebb (the e2e logins and clears held only on the first run). Pin:
  none in the unit tests; see "Logging in from a test" above.
- A hit test that sees what the user cannot: e923338 (images with
  `pointer-events: none`; then, found in review, an image under a dialog got
  image items). Pins: `src/__tests__/electron-context-menu.spec.ts`; real app:
  `e2e-context-menu.mjs`.
- An upstream release that replaces Jumble Chad: db53bdd (the updater runs only
  with an `app-update.yml`; the fork's build config has no publish target).
  Pins: `src/__tests__/update-config.spec.ts`,
  `src/__tests__/fork-app-icon.spec.ts`.

**UI job screenshots** (`UI: yes`): start the web build with
`./node_modules/.bin/vite --host localhost --port <5100–5199> --strictPort`
(sandbox: `--host 0.0.0.0`, ports 4000–4099). Serve it on `localhost`, not on an
IP address (YouTube embeds, see above). Then follow step 3 of the skill, and
stop the server after. The page reads from public relays when it loads: stay
logged out, or log in read-only with an npub, never with Chad's key, and publish
nothing. The screenshots show the web build only. The desktop-only parts (the
right-click menu, the unlock screen, the YouTube shim) need the real app (rule
10, the e2e scripts above); say so in the job's `notes.md`.
