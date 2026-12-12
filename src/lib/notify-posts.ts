// Fork (ChadFarrow/jumble): the notification bell on a profile.
//
// A person with the bell on gets their new top-level notes (kind 1) in the
// in-app Notifications list. The list of belled people is a NIP-78 app-data
// event (kind 30078, d tag NOTIFY_POSTS_D_TAG) whose whole content is
// NIP-44 encrypted to the account itself, so it follows the account to its
// other Jumble Chad installs and nobody else can read who is belled.
// A copy is kept in localStorage per account, so the bell subscription can
// start before any relay answers.
import { kinds, NostrEvent } from 'nostr-tools'
import { getParentStuff } from './event-core'

export const NOTIFY_POSTS_D_TAG = 'jumble-notify-posts'
export const NOTIFY_POSTS_MAX_ITEMS = 500
// A new bell shows notes from this long before it was turned on, so the
// first notes of a person show at once without flooding the list.
export const NOTIFY_POSTS_BACKFILL_SECONDS = 24 * 60 * 60
// The subscription never asks for more than this far back.
export const NOTIFY_POSTS_MAX_LOOKBACK_SECONDS = 30 * 24 * 60 * 60

export type TNotifyPostsItem = { pubkey: string; since: number }
export type TNotifyPostsList = { items: TNotifyPostsItem[]; updatedAt: number }

const HEX_PUBKEY = /^[0-9a-f]{64}$/

export function parseNotifyPostsItems(value: unknown): TNotifyPostsItem[] {
  if (!value || typeof value !== 'object') return []
  const items = (value as { items?: unknown }).items
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  const result: TNotifyPostsItem[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const { pubkey, since } = item as { pubkey?: unknown; since?: unknown }
    if (typeof pubkey !== 'string' || !HEX_PUBKEY.test(pubkey) || seen.has(pubkey)) continue
    if (typeof since !== 'number' || !Number.isInteger(since) || since < 0) continue
    seen.add(pubkey)
    result.push({ pubkey, since })
    if (result.length >= NOTIFY_POSTS_MAX_ITEMS) break
  }
  return result
}

export function parseNotifyPostsPlaintext(plainText: string): TNotifyPostsItem[] {
  try {
    return parseNotifyPostsItems(JSON.parse(plainText))
  } catch {
    return []
  }
}

export function serializeNotifyPostsItems(items: TNotifyPostsItem[]): string {
  return JSON.stringify({ v: 1, items: items.map(({ pubkey, since }) => ({ pubkey, since })) })
}

export function toggleNotifyPostsItem(
  items: TNotifyPostsItem[],
  pubkey: string,
  now: number
): TNotifyPostsItem[] {
  if (items.some((item) => item.pubkey === pubkey)) {
    return items.filter((item) => item.pubkey !== pubkey)
  }
  return [...items, { pubkey, since: now - NOTIFY_POSTS_BACKFILL_SECONDS }]
}

export function isTaggingPubkey(event: NostrEvent, pubkey: string): boolean {
  return event.tags.some((tag) => tag[0] === 'p' && tag[1] === pubkey)
}

function isTopLevel(event: NostrEvent): boolean {
  const { parentEventId, parentExternalContent } = getParentStuff(event)
  return !parentEventId && !parentExternalContent
}

/** A top-level kind 1 note in the notification list that does not tag the
 *  account came from the bell subscription: the mentions subscription asks
 *  for #p, and the bell keeps top-level notes only. */
export function isNotifyPostEvent(event: NostrEvent, accountPubkey?: string | null): boolean {
  return (
    !!accountPubkey &&
    event.kind === kinds.ShortTextNote &&
    event.pubkey !== accountPubkey &&
    !isTaggingPubkey(event, accountPubkey) &&
    isTopLevel(event)
  )
}

/** Keep only top-level kind 1 notes of a belled person, made after the bell's `since`. */
export function isWantedNotifyPost(
  event: NostrEvent,
  sinceByPubkey: ReadonlyMap<string, number>,
  accountPubkey: string
): boolean {
  if (event.kind !== kinds.ShortTextNote || event.pubkey === accountPubkey) return false
  const since = sinceByPubkey.get(event.pubkey)
  if (since === undefined || event.created_at < since) return false
  return isTopLevel(event)
}

export function getNotifyPostsSubscriptionSince(items: TNotifyPostsItem[], now: number): number {
  // Whole days, so the timeline key (which holds the filter) stays the same
  // from one start to the next and its cache is used.
  const day = 24 * 60 * 60
  const floor = Math.floor((now - NOTIFY_POSTS_MAX_LOOKBACK_SECONDS) / day) * day
  const oldest = Math.min(...items.map((item) => item.since))
  return Math.max(floor, Math.floor(oldest / day) * day)
}

const cacheKey = (accountPubkey: string) => `forkNotifyPosts:${accountPubkey}`

export function readNotifyPostsCache(accountPubkey: string): TNotifyPostsList | null {
  try {
    const raw = window.localStorage.getItem(cacheKey(accountPubkey))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    const updatedAt = typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0
    return { items: parseNotifyPostsItems(parsed), updatedAt }
  } catch {
    return null
  }
}

export function writeNotifyPostsCache(accountPubkey: string, list: TNotifyPostsList) {
  try {
    window.localStorage.setItem(
      cacheKey(accountPubkey),
      JSON.stringify({ updatedAt: list.updatedAt, items: list.items })
    )
  } catch {
    // ignore: the relay copy is the source of truth
  }
}
