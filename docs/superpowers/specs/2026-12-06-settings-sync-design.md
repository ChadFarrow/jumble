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

### A. An encrypted app-data event on his relays (recommended with an nsec login)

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
- **Signing:** each publish needs a signature and an encryption with his key,
  and each read a decryption. With an nsec login (password) this is silent. With
  Clave (remote signer), each sync sends requests to his phone. The fork's notes
  record both logins (2026-11-26: "nsec with Jumble's password", and "Chad uses
  only Clave in Jumble Chad"), so question 1 asks which one is true now.
- **Privacy:** only his key can read the content. A relay can see that his key
  has a "jumble-chad/settings" event, its size and when it changes.
- **Works with a third machine** with no extra step.

### A2. The same event, with a separate sync key

As A, but the app signs and encrypts the settings event with a separate sync
key, not with his Nostr key. The Mac app makes the key once and shows it; he
pastes it once into the laptop app (Settings, one field). The key stays in each
app's encrypted store.

- **What syncs:** the same list as A.
- **Cost:** A, plus a pairing field and the key store. One paste per new
  machine. No request ever goes to his signer, so it works with Clave too.
- **Privacy:** better than A: the event's author is the sync key, so a relay
  cannot link the event to his pubkey. Anyone with the sync key can read and
  change his settings, so it is a secret like a password.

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

1. **How do you sign in to Jumble Chad: nsec with a password, or Clave?** The
   answer picks between A and A2.
2. **Which way?** A (automatic, his own key; silent with an nsec login), A2
   (automatic, a sync key that he pastes once; works with Clave), or B (export
   and import a file by hand). Recommended: A with an nsec login, A2 with Clave.
3. **Which relays keep the settings event (A or A2)?** All his write relays, or
   only his own Haven relay. Recommended: all his write relays (the content is
   encrypted, and a sync still works when one relay is down).

**Default (my call, he can change it):** the single-column layout and the
collapsed sidebar stay per machine (the laptop screen is smaller); everything
else in the list syncs.

## Left to the builder (after the answers)

- the exact allowlist and its key names in the event
- when to read (start, focus, a timer) and how to apply without a loss of state
  in open screens
- the first sync: on a machine with no event yet, publish its settings; on a
  machine that finds an event, take the event's values (the Mac is the source
  the first time)
- tests: unit tests for the merge and the allowlist; an e2e with a throwaway key
  and a local relay; no COUNT to Haven; no request to his signers
- A2 only: the format of the sync key (an `nsec`-style string is easy to paste)
  and where each app keeps it (main's encrypted secrets store, not local
  storage)
