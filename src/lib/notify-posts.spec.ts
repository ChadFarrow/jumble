import { finalizeEvent, getPublicKey, kinds } from 'nostr-tools'
import { describe, expect, it, vi } from 'vitest'
import { getNotificationFilterType, notificationFilter } from './notification'
import { NotificationProcessor } from './notification-processor'
import {
  getNotifyPostsSubscriptionSince,
  isNotifyPostEvent,
  isWantedNotifyPost,
  NOTIFY_POSTS_BACKFILL_SECONDS,
  NOTIFY_POSTS_MAX_ITEMS,
  parseNotifyPostsPlaintext,
  serializeNotifyPostsItems,
  toggleNotifyPostsItem
} from './notify-posts'

const ME = 'a'.repeat(64)
const BELLED = 'b'.repeat(64)
const OTHER = 'c'.repeat(64)

function note(pubkey: string, createdAt: number, tags: string[][] = []) {
  return {
    id: `${pubkey.slice(0, 4)}${createdAt}`.padEnd(64, '0'),
    pubkey,
    created_at: createdAt,
    kind: kinds.ShortTextNote,
    tags,
    content: 'hello',
    sig: ''
  }
}

describe('notify-posts list format', () => {
  it('round-trips the items and drops bad or duplicate entries', () => {
    const items = [
      { pubkey: BELLED, since: 100 },
      { pubkey: OTHER, since: 200 }
    ]
    expect(parseNotifyPostsPlaintext(serializeNotifyPostsItems(items))).toEqual(items)
    expect(
      parseNotifyPostsPlaintext(
        JSON.stringify({
          items: [
            { pubkey: BELLED, since: 1 },
            { pubkey: BELLED, since: 2 },
            { pubkey: 'npub1xyz', since: 1 },
            { pubkey: OTHER, since: -1 },
            { pubkey: OTHER, since: '5' },
            null
          ]
        })
      )
    ).toEqual([{ pubkey: BELLED, since: 1 }])
    expect(parseNotifyPostsPlaintext('')).toEqual([])
    expect(parseNotifyPostsPlaintext('not json')).toEqual([])
  })

  it('caps the list', () => {
    const many = Array.from({ length: NOTIFY_POSTS_MAX_ITEMS + 5 }, (_, i) => ({
      pubkey: i.toString(16).padStart(64, '0'),
      since: 1
    }))
    expect(parseNotifyPostsPlaintext(JSON.stringify({ items: many }))).toHaveLength(
      NOTIFY_POSTS_MAX_ITEMS
    )
  })

  it('toggles a person on (with a short backfill) and off', () => {
    const on = toggleNotifyPostsItem([], BELLED, 10_000_000)
    expect(on).toEqual([{ pubkey: BELLED, since: 10_000_000 - NOTIFY_POSTS_BACKFILL_SECONDS }])
    expect(toggleNotifyPostsItem(on, BELLED, 10_000_100)).toEqual([])
  })

  it('asks relays for whole days, at most 30 days back', () => {
    const day = 86_400
    const now = 1000 * day + 500
    expect(getNotifyPostsSubscriptionSince([{ pubkey: BELLED, since: now - 10 }], now)).toBe(
      1000 * day
    )
    expect(getNotifyPostsSubscriptionSince([{ pubkey: BELLED, since: 0 }], now)).toBe(970 * day)
  })
})

describe('which notes the bell keeps', () => {
  const since = new Map([[BELLED, 1000]])

  it('keeps a top-level note of a belled person after the bell time', () => {
    expect(isWantedNotifyPost(note(BELLED, 1000), since, ME)).toBe(true)
    expect(isWantedNotifyPost(note(BELLED, 1500, [['q', 'f'.repeat(64)]]), since, ME)).toBe(true)
  })

  it('drops replies, old notes, other kinds and people without the bell', () => {
    expect(isWantedNotifyPost(note(BELLED, 999), since, ME)).toBe(false)
    expect(
      isWantedNotifyPost(note(BELLED, 1500, [['e', 'f'.repeat(64), '', 'reply']]), since, ME)
    ).toBe(false)
    expect(isWantedNotifyPost({ ...note(BELLED, 1500), kind: kinds.Repost }, since, ME)).toBe(false)
    expect(isWantedNotifyPost(note(OTHER, 1500), since, ME)).toBe(false)
  })
})

describe('bell notes in the notification list', () => {
  it("are 'posts' when they do not tag the account, and mentions when they do", () => {
    expect(isNotifyPostEvent(note(BELLED, 1), ME)).toBe(true)
    expect(getNotificationFilterType(note(BELLED, 1), ME)).toBe('posts')
    expect(getNotificationFilterType(note(BELLED, 1, [['p', ME]]), ME)).not.toBe('posts')
    expect(isNotifyPostEvent(note(ME, 1), ME)).toBe(false)
    expect(isNotifyPostEvent(note(BELLED, 1), null)).toBe(false)
  })

  it('skip the trust score but keep the mute list', async () => {
    const options = {
      pubkey: ME,
      mutePubkeySet: new Set<string>(),
      meetsMinTrustScore: vi.fn(async () => false),
      validateZapReceipt: async () => false
    }
    expect(await notificationFilter(note(BELLED, 1), options)).toBe(true)
    expect(options.meetsMinTrustScore).not.toHaveBeenCalled()
    expect(await notificationFilter(note(BELLED, 1, [['p', ME]]), options)).toBe(false)
    expect(
      await notificationFilter(note(BELLED, 1), { ...options, mutePubkeySet: new Set([BELLED]) })
    ).toBe(false)
  })

  it('stay when "Hide indirect" is on', async () => {
    const options = {
      pubkey: ME,
      mutePubkeySet: new Set<string>(),
      hideIndirect: true,
      meetsMinTrustScore: async () => true,
      validateZapReceipt: async () => false
    }
    expect(await notificationFilter(note(BELLED, 1), options)).toBe(true)
  })

  it('never reach a system notification', async () => {
    // Chad: "I don't really need Mac notifications." The processor that feeds
    // system notifications needs a p tag for the account; a bell note has none.
    const accountKey = new Uint8Array(32).fill(8)
    const account = getPublicKey(accountKey)
    const post = finalizeEvent(
      { kind: 1, created_at: 1700000000, tags: [], content: 'new note' },
      new Uint8Array(32).fill(9)
    )
    const notify = vi.fn(async () => {})
    const processor = new NotificationProcessor({
      pubkey: account,
      filters: new Set(['posts', 'mentions', 'quotes']),
      filter: async () => true,
      canNotify: () => true,
      notify,
      now: () => 1700000010
    })
    expect(await processor.process(post)).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })
})
