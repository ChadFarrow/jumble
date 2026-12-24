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
  Without `-R`, gh can pick the parent repo. Each clone also needs
  `gh repo set-default ChadFarrow/jumble` (see "Merging: no review gate").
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
- **Jumble Chad also runs on Chad's Linux Mint laptop** (Chad, 2026-12-06), as
  one x64 AppImage. The Mac is the hub: run `./scripts/fork/build-linux.sh
  --install` on the Mac. electron-builder cross-builds the AppImage there (the
  app has no native modules; about 12 s), and the script copies it over
  `ssh laptop` (no sudo) to `~/Applications/Jumble-Chad.AppImage`, with the
  menu entry `~/.local/share/applications/jumble-chad.desktop`, the icon
  `~/.local/share/icons/hicolor/256x256/apps/jumble-chad.png` and a trusted
  launcher on the Desktop (XFCE wants the `metadata::xfce-exe-checksum` that
  the script sets). It refuses while the app runs on the laptop
  (`pgrep -x jumble-chad`); ask Chad to quit it there. `--check` starts the
  installed app once and checks it (step 4 of "Merging"). Same config file, same
  rules: no publish target, no `app-update.yml`, the updater stays off. The
  laptop runs Mint 22.3 XFCE on X11, with user namespaces allowed (the Chromium
  sandbox works with no SUID helper) and gnome-keyring: the data folder is
  `~/.config/Jumble Chad`, and safeStorage keeps its key in the login keyring
  (libsecret, item attribute `application` = `Jumble Chad`). Electron takes the
  X11 window class from `desktopName` (set to `jumble-chad.desktop` in the
  config; upstream's is `com.codytseng.jumble`), and the `.desktop` file has
  `StartupWMClass=jumble-chad`. Linux reads the window icon from the window,
  so the build ships `icon-chad-256.png` as `resources/icon-chad.png` and
  `electron/main/window-icon.ts` sets it (Linux only). Do not start anything on
  the laptop but the installed app (Chad, 2026-12-06: the Mac mini is the hub).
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
  Jumble. The Linux build uses it too, and `scripts/fork/icon-chad-256.png`
  (`sips -z 256 256 scripts/fork/icon-chad.png --out scripts/fork/icon-chad-256.png`)
  is its window and menu icon. Upstream's icon (`public/pwa-512x512.png`) is unchanged. The 16 and 32 px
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
  Since upstream c01a91ad the notification REQ is two sub-requests (`#p`, and
  `#P` for NIP-22 comments). `client.subscribeTimeline` passes partial results
  on only after half of its sub-requests ended, so the service sets the fork
  option `partialResults: true` (threshold 0). Without it the first rows came
  after 4.2 s instead of about 0.1 s (2026-12-12 sync: 107 ms after the
  REQ, 24 ms after a refresh).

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

- Blossom links with no file extension show as pictures
  (`src/lib/blossom-blob.ts`, `src/components/BlossomBlob`, a few lines in
  `src/components/Content/index.tsx`). Jumble decides "image" by the file
  extension only (`isImage` in `src/lib/url.ts`), so a Blossom blob URL
  `https://<server>/<sha256>` (BUD-01) showed as a plain link: Chad's notes
  with `https://podtards.com/8d8a…3fdf` (image/webp, 2026-12-06). Those notes
  had no `imeta` tag for the URL, so a NIP-92 `m` check would not have helped.
  Upstream (also its BUD-10 `blossom:` branch) still decides by extension.
  `Content` turns a `url` node into a `blossom-blob` node when the URL is
  https and its whole path is one sha256 (a hash under a prefix, such as
  `/tx/<hash>`, stays a link and is never requested), and only when media may
  load (`autoLoadMedia`, `mustLoadMedia` or revealed media): with the media
  policy "never" no request goes out and the link stays. The parser is not
  changed, so DMs, previews, the profile text and the feed summary keep the
  link. `BlossomBlob` shows the link and loads the blob with `new Image()` (no
  CORS needed; through `blossomService.getValidUrl`, so the Blossom cache
  applies, then the author's other servers by `tryNextUrl`, as `ImageGallery`
  does; at most 5 loads). A picture is remembered per URL; a failure is not, so
  the next showing probes again (an outage or an offline start does not pin the
  link). Then it shows the picture in its own
  one-image `ImageGallery` (the note's other images keep their lightbox
  order), or else hands it to `MediaPlayer`, which plays video or audio and
  falls back to the link (an HTML page, a dead server). It gets no link
  preview card. Not covered: markdown notes (`MarkdownContent`).

- A bell on a profile (`src/components/Profile/NotifyBellButton.tsx`, next to
  the star) puts that person's new notes in the in-app Notifications list
  (Chad, 2026-12-12: "I just want the notifications to be in the app and not
  the Mac"). Only top-level kind 1 notes: no replies, no reposts. A new bell
  shows the person's notes of the last 24 h, then every new one. They show in
  All (they count in the unread badge) and in a new Posts tab, as "posted a
  new note" (`PostNotification.tsx`); "Hide indirect" does not hide them
  (`notificationFilter`); the mute list applies, the trust score
  does not. They never become a system notification: the service adds them
  without `emitNewEvent`, and `NotificationProcessor` needs a `p` tag for the
  account, which a bell note has not. A kind 1 in the list that does not tag
  the account and has no parent is a bell note (`isNotifyPostEvent`,
  classified `'posts'` in `getNotificationFilterType`).
  Storage (`src/lib/notify-posts.ts`, `src/providers/NotifyPostsProvider.tsx`):
  one NIP-78 event, kind 30078, d `jumble-notify-posts`, its content NIP-44
  encrypted to the account itself (`{v:1, items:[{pubkey, since}]}`), so the
  list follows the account to the laptop and nobody else sees it. NIP-51 has
  no notify list (checked 2026-12-12); 10010 is the star (pinned feed).
  A copy is in localStorage (`forkNotifyPosts:<pubkey>`), so the bell
  subscription starts before any relay answers; the relay copy wins when it
  is newer, and a toggle first waits for it. The bell needs a signer that can
  encrypt (an npub login cannot turn it on).
  The service (`src/services/notification.service.ts`) runs the bell
  subscription apart from the mentions one: own array, own closer, started
  without waiting, on the belled people's outbox relays
  (`generateSubRequestsForPubkeys`), `since` the oldest bell (whole days, 30
  days at most), limit 300 per REQ (relays cannot leave out replies; the list
  keeps 100), saved to IndexedDB. A bell change restarts only
  it. `getEvents()` merges both and holds back bell notes older than the
  loaded mentions until "load more". Saved notification tabs get the
  `posts` filter in All and the Posts tab once (`forkNotificationPostsTabAdded`
  in `local-storage.service.ts`). New strings are English only (no locale
  file edits, so upstream merges stay clean).

- The red X and Cmd+W hide the window on macOS, as in Mail (Chad, 2026-12-19;
  `electron/main/hide-on-close.ts`, wired in `electron/main/index.ts`). The page
  stays loaded, so the Dock icon, a second start or a click on a notification
  shows the same page at the same scroll position, and **asks for no password**:
  the password of a protected key is asked at a page load only, so never reload
  or recreate the window on show. The one reload is for a page that crashed
  while hidden. `before-quit` sets `quitting`, so Cmd+Q, Quit in the Dock menu,
  a logout and SIGTERM close the window as before. In full screen the window
  leaves it first. The X pauses video and audio (also YouTube), but not
  picture-in-picture; minimize and Cmd+H let them play. Linux and Windows are
  not changed. `backgroundThrottling` stays at its default: a page
  hidden for more than 5 min got 0.09 timer ticks/s (of 1), and a system
  notification still came 0.01 to 0.2 s after the event, because relay events
  come by IPC, not by a timer. Dev app, 2026-12-19, open and hidden: 0.06% CPU
  hidden and 4% open with no traffic, about 9.5% for both with a note every
  2 s; 185 MB hidden (180 to 370 MB open, 89 MB with the window destroyed).
  electron-updater's `quitAndInstall` closes the windows before `before-quit`,
  so it would need `before-quit-for-update`; the fork has no updater.

- A video plays only on a click, and with sound (Chad, 2026-12-24: "I only want
  to play videos when I click on them"). Two fork defaults: Autoplay is off
  (`local-storage.service.ts`; the switch in Settings > General stays), and
  `muteMedia` starts as `false` (`UserPreferencesProvider.tsx`; upstream starts
  muted). The switch is stored under the fork key `forkAutoplay`, so an
  `autoplay` = `true` from before does not count. With the switch on, videos
  start with sound. A mute in one player still holds for all until the next
  start. YouTube can remember a mute, so the shim page (`media-server.ts`) sets
  the mute state when the player is ready. The click on "Click to load YouTube
  video" (Media auto-load off, Markdown notes) also plays it (`playOnReady`,
  desktop player only); "Show media" only shows, then a click plays.

- **Upstream sync (2026-12-12, 17 commits).** Upstream c01a91ad moved the
  mute, trust and "Hide indirect" checks from `NotificationItem` into
  `notificationFilter` (`useNotificationFilter`): fork exceptions for bell
  notes go there. Upstream ad4a4d2e moved Electron safeStorage to the async
  API. Checked on the Mac mini with the dev app: a `renderer-state.enc` written
  by the old build (sync) restores in the new build, and the other way. Both
  sides added `src/services/notification.service.spec.ts`: upstream's keeps the
  name, the fork's is `notification.service.partial.spec.ts`.

### Tests

- **No test posts to a public relay, also not from a throwaway key** (Chad,
  2026-12-19). Put `~/Vibe/vibe-kit/test-net/local-only.sh --test` in front of
  `npm test` and of the e2e scripts below that use a local relay
  (`e2e-notify-bell.mjs`, `e2e-notify-bell-electron.mjs`,
  `e2e-nostrconnect.mjs`, `e2e-click-to-play.mjs`). The other e2e scripts read public relays with a
  read-only npub or no login, so they cannot sign an event: they need
  `local-only.sh --open` (Chad gets a box).
- The local relay: `scripts/fork/local-relay.mjs` (`startLocalRelay`,
  `makeProfile`, `launchDevApp`). Every host name but localhost is this one TLS
  relay on 127.0.0.1, in Chromium (`--host-resolver-rules`) and in the Electron
  main process (`local-net.cjs`, loaded with `electron -r`, which also puts the
  data folder in a temp folder). So the app keeps its own relay URLs, and no list
  in a test can miss one. A new e2e script that logs in with a key uses it.
- Unit tests guard themselves: `vitest.config.ts` (an upstream file, one fork
  line) loads `scripts/fork/loopback-only.cjs`, a copy of the kit's file, so
  CI and Linux are covered too. Pin: `src/__tests__/loopback-only.spec.ts`.
- Unit: `npm test`. Upstream's CI also runs `npm run lint` and `npm run build`.
  `bash scripts/fork/checks.sh` runs all three, plus the Electron typecheck, the
  way CI does (see "Merging: no review gate").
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
  `JUMBLE_E2E_SLOW_RELAY` (default `wss://relay.damus.io/`, must be one of the
  npub's read relays; `hist.nostr.land` was the default until it left ChadF's
  read relays, which failed two checks on 2026-12-12), `JUMBLE_E2E_SLOW_MS` (default 8000). On a cold start with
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
  rebuilt first; local relay). The script plays the signer with a throwaway key
  (it refuses `sign_event`, so the app publishes nothing)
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
- Real app, Blossom: `node scripts/fork/e2e-blossom-blob.mjs` (renderer
  rebuilt first). No login. It opens ChadF's onlyboosts note of 2026-12-06
  (`https://podtards.com/8d8a…3fdf` in quotes, a .png banner and an episode
  link) and checks that the blob loads as an `<img>`, the banner still loads
  and the episode link stays a link. With the marking turned off it fails
  (checked 2026-12-06). Env: `JUMBLE_E2E_NOTE`, `JUMBLE_E2E_BLOB_HASH`,
  `JUMBLE_E2E_LINK`. Unit tests: `src/lib/blossom-blob.spec.ts`.
- Bell, web build: `npx vite build --outDir <dir>`, then
  `JUMBLE_E2E_WEB_DIR=<dir> node scripts/fork/e2e-notify-bell.mjs`. It serves
  the build with `vite preview` on `localhost:4180`, starts headless Chrome
  (`CHROME_PATH`, muted, temporary profile, 1280x900) and uses two throwaway
  keys on the local relay: A logs in with its nsec, B posts. 18 checks: bell
  on, A's encrypted list on the relay, B's new note in the unread count and
  in Notifications (not B's reply, not B's note of 3 days ago), the Posts tab,
  the one-time tab migration (it seeds upstream's four saved tabs first), the
  profile row at 390 px (CDP `mobile: true`: no overflow, bell 24 px or more),
  bell and note after a browser restart, the bell from the relay copy alone,
  bell off. It closes the first-start "Enable system notifications?" dialog.
- Real app, hide on X: `node scripts/fork/e2e-hide-on-close.mjs` (macOS, renderer
  rebuilt first; local relay, ncryptsec login of a throwaway key). Red X, Cmd+W,
  the Dock (`open` sends the same event), a second start, a notification and a
  click on it, full screen, a crash while hidden, and three quits while hidden
  (Cmd+Q, SIGTERM, the quit Apple event of the Dock and a logout). It takes the
  keyboard focus and switches the Space for about 3 s. Run it alone: `open`
  goes to any app that runs from this `node_modules/electron`. Do not give it the
  `--disable-background*` flags: they hide the throttling.
  **Playwright cannot test a hidden window:** it emulates focus on every page
  (`Emulation.setFocusEmulationEnabled`), so the hidden page says `visible` and
  `hasFocus()`, the app sends no system notification, and nothing is throttled
  (2026-12-19: 0 notifications in 90 s, which looked like an app bug). Use
  `launchBareApp` of `local-relay.mjs`, which attaches no debugger. Also:
  `SecretsStore.load()` returns the bundle of the app start, also after a page
  reload, so a test that saves a key must start the app again; and macOS sends
  the `hide` event for a covered window too.
  Unit tests: `src/__tests__/hide-on-close.spec.ts`.
- Real app, click to play: `node scripts/fork/e2e-click-to-play.mjs` (renderer
  rebuilt first; local relay, needs `ffmpeg`; about 25 s, three apps at once).
  Video files and a fake YouTube API come from the local relay (`serve` of
  `startLocalRelay`). Unit tests: `src/providers/media-defaults.spec.ts`.
- Bell, real app: `node scripts/fork/e2e-notify-bell-electron.mjs` (renderer
  rebuilt first). Read-only npub login of a throwaway key with the bell list
  in its local copy; checks that the bell REQ goes through the main relay pool
  and that B's note reaches the unread count and the list. A second start keeps
  IndexedDB and holds back every answer to the bell REQs: the note must still
  show (from the saved copy; 38 ms on 2026-12-12). A live event counts
  as new only when its `created_at` is after the second of the timeline's EOSE
  (`_subscribeTimeline`), so a test waits 3 s after the REQ before it publishes.
  Unit tests: `src/lib/notify-posts.spec.ts`,
  `src/services/notification.service.bell.spec.ts`.
- Real app on Linux with no keyring (the Ubuntu sandbox, under `xvfb-run -a`;
  2026-12-10): `npm ci` (npm 11.19) left `node_modules/electron` with no
  binary; `node node_modules/electron/install.js` downloads it. The dev app
  then opens at "Create password" (no system keychain), before any page: a
  test fills both password fields with a throwaway password and deletes
  `~/.config/jumble-dev` afterwards.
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

### Merging: no review gate

**This fork has no review gate and no UI batch** (Chad, 2026-11-30: "for
jumble changes, since this is just a fork of an existing product that I'm just
kind of tweaking, can we remove this PR barrier for me? And when I want to
change, we just build it out, test it, and then just merge it because it's only
for personal use."). The vibe-kit gate applies only when `checks.sh` is at the
root of `master`, so the file lives at `scripts/fork/checks.sh`. Do not move it
back to the root: that turns the gate on again (review agents, and UI changes
held in `ui-batch` for Chad's merge). An agent builds, tests and merges its
own PR (workspace rules 7 and 10):

1. Branch or worktree from `master`. `gh pr create -R ChadFarrow/jumble --base master`.
2. Test: `bash scripts/fork/checks.sh`, the unit tests of the change, the
   desktop e2e scripts that touch it (see "Tests"), and the web build in
   headless Chrome when the change shows there (serve it on `localhost`, read
   only, never with Chad's key; phone width with CDP device emulation).
3. Wait for CI: `gh pr checks <n> --watch -R ChadFarrow/jumble`. Then merge:
   `gh pr merge <n> --squash --match-head-commit <sha> -R ChadFarrow/jumble`.
4. Install (Chad, 2026-11-30: "Install if app closed"): fast-forward `master`
   in a clean checkout, and when `pgrep -f "/Applications/Jumble Chad.app/"`
   finds nothing, run `./scripts/fork/build-mac.sh --install`. When the app
   runs, ask Chad to quit it, and install after he says so. Tell him that macOS
   can ask for "Jumble Chad Safe Storage" on the first open (Always Allow).
   Then install on the laptop too (Chad, 2026-12-06), from the same checkout on
   the Mac: `./scripts/fork/build-linux.sh --install`. Exit 1 means the app
   runs on the laptop: ask Chad to quit it there, and run it again after he says
   so. Exit 4 means no ssh to the laptop (off, asleep or away from home): tell
   Chad that the laptop install waits, and do it when he says the laptop is on.
   A change that touches the Linux build or `electron/main/` also gets
   `./scripts/fork/build-linux.sh --check`: it starts the installed app once in
   the laptop's desktop session with `--mute-audio` (a window shows on Chad's
   screen for about 15 s), checks that the processes stay up, the window class
   is `jumble-chad` and the window icon is 256 px, prints the log, quits the app
   with SIGTERM and deletes the log. It must print `CHECK: PASS`. It refuses
   while Chad's own instance runs.
   Delete the `release/` folder that the build made in a worktree.

**`scripts/fork/checks.sh`** runs, from the repo root: Node against `.nvmrc`,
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
scripts (they open the real app and talk to relays), the Electron bundle and
electron-builder (they write `dist-electron/` and `release/`), the PWA precache
list, the Android build, upstream CI's desktop jobs and `npm audit`.

- **CI: `.github/workflows/fork-checks.yml`** runs the same file on each PR to
  `master`, with no secret, a read-only token and no artifact.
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
  **Since 2026-12-01 nothing runs:** the last run was 02:25 UTC that day.
  `gh workflow run ci.yml` answers HTTP 422 "Actions has been disabled for this
  repository" (2026-12-06), while `gh api repos/ChadFarrow/jumble/actions/permissions`
  still says `enabled: true`, and all three workflows show `active`. Who or
  what turned it off is not known. So a PR gets no checks (`gh pr checks`:
  "no checks reported"; only queued `vercel` and `claude` suites with no
  runs), and #12 and #14 merged without CI after `checks.sh` and the e2e
  scripts passed locally. Do not wait for checks that cannot come; check the
  422 first.
- **Once per clone: `gh repo set-default ChadFarrow/jumble`.** With no default,
  a bare `gh pr …` can reach `upstream` (CodyTseng/jumble). Check with
  `gh repo view --json nameWithOwner`. The setting lives in `.git/config`, so
  worktrees share it. Still pass `-R ChadFarrow/jumble` to every gh command.
- **A sync PR merges with `--merge`, never `--squash`** (step 3 is for
  fork work): a squash leaves upstream's commits out of `master`'s history,
  so the next sync meets them again as conflicts. PR #18 (2026-12-12) was
  the first sync merged this way; `git merge-base --is-ancestor
  upstream/master master` must then be true.
- **An upstream sync keeps these files.** `scripts/fork/checks.sh`,
  `fork-checks.yml` and this section are fork-only, so a merge of
  `upstream/master` keeps them (on a conflict in this `CLAUDE.md`, keep
  upstream's lines and the fork's sections). Two things can fail the checks
  after a sync: an upstream change to the `build`, `test` or `lint` script of
  `package.json` (change `MIRRORED` in `scripts/fork/checks.sh` in the same
  PR), and an upstream test that skips or that `vitest.config.ts` does not
  include.
- **No deploy.** The fork ships only as Chad's local desktop builds
  (`./scripts/fork/build-mac.sh --install` on the Mac,
  `./scripts/fork/build-linux.sh --install` for the laptop): no web deploy, no release, no store
  build. A merge to `master` changes nothing for Chad until the build is
  installed (step 4).

**Hot spots: places this fork broke before.** A diff that touches one keeps its
pin, or adds one where there is none.
- A read that waits for a relay that never answers: b72726e (notifications
  waited for the slowest read relay, up to the 10 s EOSE timeout), then 023aebb
  (each read to `nos.lol` waited 10 s), then the 2026-12-12 upstream sync
  (two sub-requests held partial results back; `e2e-notifications.mjs` passed
  at 4.2 s against its old 6 s limit, so its limit is now
  `JUMBLE_E2E_FIRST_MS`, default 2500). Pins:
  `src/services/notification.service.partial.spec.ts` (also: `partialResults`),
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
- A second subscription in the notification service: the bell (2026-12-12).
  The mentions EOSE replaces `events`, so bell notes live in their own array;
  bell notes never go to `emitNewEvent` (system notifications). Pins:
  `src/services/notification.service.bell.spec.ts`,
  `src/lib/notify-posts.spec.ts`; real app: `e2e-notify-bell-electron.mjs`,
  `e2e-notifications.mjs`.
- A link to a picture with no file extension: the Blossom blob URL showed as
  a plain link (2026-12-06). Pins: `src/lib/blossom-blob.spec.ts`; real app:
  `e2e-blossom-blob.mjs`.
- A window that only hides must still close when the app quits, and must not
  load its page again (a reload asks for the password). Pins:
  `src/__tests__/hide-on-close.spec.ts`; real app: `e2e-hide-on-close.mjs`.
- An upstream release that replaces Jumble Chad: db53bdd (the updater runs only
  with an `app-update.yml`; the fork's build config has no publish target).
  Pins: `src/__tests__/update-config.spec.ts`,
  `src/__tests__/fork-app-icon.spec.ts`.
- The Linux window looked like upstream's: the first laptop build (2026-12-06)
  had WM_CLASS `com.codytseng.jumble` (Electron takes it from `desktopName`, not
  from `productName` or `executableName`) and no window icon. Pins:
  `src/__tests__/fork-app-icon.spec.ts` (desktopName, StartupWMClass, the
  256 px icon), `src/__tests__/window-icon.spec.ts`; real app: the start check
  in step 4 (`build-linux.sh --check`).
