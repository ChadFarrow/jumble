# Settings sync between the Mac and the laptop: options

> [!note] Draft: Chad decides. Nothing is built until Chad answers the three
> questions at the end.

**Status:** plan, 2026-12-06. Fork-only (ChadFarrow/jumble).

## Why

Chad runs "Jumble Chad" on the Mac mini and, since 2026-12-06, on the Linux Mint
laptop (Chad: "since it's just my own personal copy, if some way we could figure
out the sync of the settings between them, that would be nice"). A setting that
he changes on one machine should show up on the other, without a step for him.

## What already follows his Nostr account

These are Nostr events signed by his key. Each machine reads them from his
relays after the login. They need no new work:

- profile (kind 0), follows (kind 3), relay list (kind 10002)
- mute list (kind 10000), with the muted words (the old local muted words move
  into it once, `MUTED_WORDS_MIGRATED_PUBKEYS`)
- bookmarks (10003), pinned notes (10001), pinned users (10010)
- favorite relays (10012) and relay sets (30002); the local `relaySets` key is
  only a leftover of an old migration, and no screen reads it
- Blossom media servers (10063), emoji list (10030) and emoji packs
- DM relays (10050) and the DM encryption key: the app has its own key sync
  between devices (a new device asks, an old device answers)
- "notifications seen up to": an app-data event (kind 30078,
  d tag `seen_notifications_at`), unless "Disable notification sync" is on

## What stays on one machine today

All of these are in the app's local storage (`src/services/local-storage.service.ts`,
keys in `StorageKey`, `src/constants.ts`). In the Electron app, main keeps an
encrypted copy (`renderer-state.enc`) and puts it back on each start.

**Preferences (sync candidates):**

- Look: theme, main color, single-column layout, collapsed sidebar
- Feeds: feed tabs, the last chosen feed per account, which kinds of notes show
  (per account), "show feed topics", "show popular notes", the list style
- Notifications: notification tabs, type and list style, "hide indirect
  notifications", muted note notifications, the system notification switches
  (all, general, DMs), "disable notification sync"
- Zaps and reactions: default zap amount and comment, quick zap, quick reaction
  and its emoji
- Media and content: autoplay, video loop, media auto-load, link previews,
  profile pictures auto-load, NSFW policy, "hide content that mentions muted
  users", minimum trust score (per account)
- Posting: client tag, default proof of work, NIP-22 replies, media upload
  service (per account)
- Services and relays: translation service (per account), default relays,
  search relays, "filter out .onion relays", "allow insecure connections",
  Blossom cache server, favicon URL template, "enable DMs"
- The app language

**Per machine (never synced):**

- the window size and place (`window-state.json` in the app's data folder)
- relays that give no answer (`unreachable-relays.json`, fork): they depend on
  the network the machine is on
- read positions and caches: last read DM times, DM sync cursors, processed
  key-sync requests, search history, dismissed tips, version and migration
  markers
- drafts (long-form drafts, post drafts)

**Secrets (never synced by this feature):**

- the accounts and their login data (`accounts`, the nsec store, `ncryptsec`)
- the NIP-46 client keys (`clientKeyPrivkeyMap`) and the DM encryption keys
  (`encryptionKeyPrivkeyMap`, `retiredEncryptionKeyPrivkeyMap`)
- the LibreTranslate API key inside the translation setting (the choice of
  service syncs, the key does not)

The fork has no settings of its own today: its features have no switches.

## Options

### A. An encrypted app-data event on his relays (recommended)

The app keeps one Nostr app-data event (NIP-78, kind 30078) for the settings,
with d tag `jumble-chad/settings`. The content is NIP-44 encrypted to his own
key. When he changes a setting, the app publishes a new version about 10 s
later. When the app starts, and every few minutes, it reads the newest version
and applies the settings that changed on the other machine.

- **What syncs:** the preferences above, from a fixed list (an allowlist, so a
  new upstream setting does not sync until we add it).
- **Merge rule (my call):** each setting carries the time of its last change;
  the newer change wins, setting by setting. One person, two machines: that is
  enough.
- **Cost:** one fork module and a few small hooks in upstream files. It uses the
  same path as the "notifications seen" event. A change arrives on the other
  machine within minutes, or at its next start. The app reads most settings
  once, when it starts, so a change from the other machine shows after the
  next start, or after an automatic reload of the window (the builder picks
  one). The apply must run inside the app's page: the app puts back its own
  saved copy of the settings on each start and undoes a change written from
  outside. Tests need a throwaway key and a local test relay (never his key,
  never his signers).
- **Signing:** each publish and each read needs his key. In Jumble Chad he logs
  in with his nsec (password), so this is silent. With a remote signer (Clave)
  every sync would ask his phone, so the feature would be off for such a login.
- **Privacy:** only his key can read the content. A relay can see that his key
  has a "jumble-chad/settings" event, its size and when it changes.
- **Works with a third machine** with no extra step.

### B. Export and import a file

Settings gets two buttons: "Export settings" saves a JSON file with the
preferences; "Import settings" reads it on the other machine.

- **What syncs:** the same list, but only when he moves the file.
- **Cost:** small code, easy to test. Each sync is a manual step for him (save,
  copy the file to the other machine, import). Easy to forget, so the two
  machines drift.
- **Privacy:** nothing leaves his machines, unless he copies the file through
  a cloud.

### Dropped: the Mac pushes the settings over ssh

The settings live inside the app's own storage, encrypted with a key from each
machine's keychain, and the app restores its own copy on each start. A change
written from outside the app is undone at the next start. So a push from the Mac
needs an export inside the app anyway: it is option B plus a script.

### Dropped: a shared sync folder

The two machines share no sync folder today (Proton Drive on the Mac, Nextcloud
on the laptop). It adds a service to both machines for what option A does with
his relays.

## Questions for Chad

1. **Which way?** A (automatic, through an encrypted event on his relays) or B
   (export and import a file by hand). Recommended: A.
2. **Which relays keep the settings event (option A only)?** All his write
   relays, or only his own Haven relay. Recommended: all his write relays (the
   content is encrypted, and a sync still works when one relay is down).
3. **Layout per machine?** Should the single-column layout and the collapsed
   sidebar stay per machine (the laptop screen is smaller), while everything
   else syncs? Recommended: yes, per machine.

## Left to the builder (after the answers)

- the exact allowlist and its key names in the event
- when to read (start, focus, a timer) and how to apply without a loss of state
  in open screens
- the first sync: on a machine with no event yet, publish its settings; on a
  machine that finds an event, take the event's values (the Mac is the source
  the first time)
- tests: unit tests for the merge and the allowlist; an e2e with a throwaway key
  and a local relay; no COUNT to Haven; no request to his signers
