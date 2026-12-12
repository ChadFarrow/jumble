// Fork: the bell subscription of the notification service.
import { NostrEvent } from 'nostr-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type THandlers = {
  onEvents: (events: NostrEvent[], eosed: boolean) => void
  onNew: (evt: NostrEvent) => void
}
type TSub = { req: { urls: string[]; filter: Record<string, unknown> }[]; handlers: THandlers }

const mocks = vi.hoisted(() => ({
  subs: [] as TSub[],
  closers: [] as ReturnType<typeof vi.fn>[]
}))

vi.mock('@/services/client.service', () => ({
  default: {
    getEventsFromIndexed: vi.fn(async () => []),
    fetchRelayList: vi.fn(async () => ({ read: ['wss://read/'], write: [], originalRelays: [] })),
    generateSubRequestsForPubkeys: vi.fn(async (authors: string[]) => [
      { urls: ['wss://outbox/'], filter: { authors } }
    ]),
    subscribeTimeline: vi.fn(async (req, handlers) => {
      mocks.subs.push({ req, handlers })
      const closer = vi.fn()
      mocks.closers.push(closer)
      return { closer, timelineKey: `k${mocks.subs.length}` }
    }),
    loadMoreTimeline: vi.fn(async () => [])
  }
}))
vi.mock('@/services/thread.service', () => ({ default: { addRepliesToThread: vi.fn() } }))
vi.mock('@/services/stuff-stats.service', () => ({
  default: { updateStuffStatsByEvents: vi.fn() }
}))
vi.mock('@/lib/relay', () => ({ getDefaultRelayUrls: () => ['wss://default/'] }))

import notificationService from './notification.service'

// Real times: the subscription never asks more than 30 days back.
const T = Math.floor(Date.now() / 1000) - 3 * 3600
const ME = 'a'.repeat(64)
const FRIEND = 'b'.repeat(64)
const STRANGER = 'c'.repeat(64)

function evt(id: string, createdAt: number, pubkey: string, tags: string[][]): NostrEvent {
  return {
    id: id.padEnd(64, '0'),
    pubkey,
    created_at: createdAt,
    kind: 1,
    tags,
    content: '',
    sig: ''
  }
}
const mention = (id: string, at: number) => evt(id, T + at, STRANGER, [['p', ME]])
const post = (id: string, at: number, tags: string[][] = []) => evt(id, T + at, FRIEND, tags)

const ids = () => notificationService.getEvents().map((e) => e.id.slice(0, 2))
const isBellSub = (sub: TSub) => Array.isArray(sub.req[0].filter.authors)
const bellSubs = () => mocks.subs.filter(isBellSub)
const mentionSubs = () => mocks.subs.filter((sub) => !isBellSub(sub))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('notificationService bell subscription', () => {
  beforeEach(() => {
    mocks.subs = []
    mocks.closers = []
    vi.clearAllMocks()
    notificationService.setNotifyPostsItems([{ pubkey: FRIEND, since: T + 1000 }])
  })

  afterEach(() => {
    notificationService.stop()
    notificationService.setNotifyPostsItems([])
  })

  it("asks the belled people's outbox relays for kind 1 since the bell time", async () => {
    await notificationService.start(ME)
    await flush()

    expect(bellSubs()).toHaveLength(1)
    const [{ urls, filter }] = bellSubs()[0].req
    expect(urls).toEqual(['wss://outbox/'])
    expect(filter).toMatchObject({ authors: [FRIEND], kinds: [1], limit: 100 })
    expect(filter.since).toBeLessThanOrEqual(T + 1000)
    expect(filter.since).toBeGreaterThan(T + 1000 - 86_400)
  })

  it('shows top-level notes only, and keeps them through the mentions EOSE', async () => {
    await notificationService.start(ME)
    await flush()

    bellSubs()[0].handlers.onEvents(
      [post('p2', 1300), post('rp', 1250, [['e', 'f'.repeat(64), '', 'reply']]), post('p1', 1200)],
      false
    )
    mentionSubs()[0].handlers.onEvents([mention('m1', 1100)], true)

    expect(ids()).toEqual(['p2', 'p1', 'm1'])
  })

  it('keeps older bell notes back until the mentions list reaches them', async () => {
    await notificationService.start(ME)
    await flush()

    bellSubs()[0].handlers.onEvents([post('p1', 1200)], true)
    // The mentions list has more below T + 1500.
    mentionSubs()[0].handlers.onEvents([mention('m1', 1500)], true)

    expect(ids()).toEqual(['m1'])
  })

  it('does not send a bell note to the new-event listeners (system notifications)', async () => {
    await notificationService.start(ME)
    await flush()
    const onNew = vi.fn()
    const off = notificationService.onNewEvent(onNew)

    bellSubs()[0].handlers.onNew(post('p3', 1400))

    expect(onNew).not.toHaveBeenCalled()
    expect(ids()).toContain('p3')
    off()
  })

  it('restarts only the bell subscription when the bell list changes', async () => {
    await notificationService.start(ME)
    await flush()
    mentionSubs()[0].handlers.onEvents([mention('m1', 1100)], true)
    bellSubs()[0].handlers.onEvents([post('p1', 1200)], true)
    const firstBellCloser = mocks.closers[mocks.subs.indexOf(bellSubs()[0])]

    notificationService.setNotifyPostsItems([])
    await flush()

    expect(firstBellCloser).toHaveBeenCalled()
    expect(mentionSubs()).toHaveLength(1)
    expect(bellSubs()).toHaveLength(1)
    expect(ids()).toEqual(['m1'])
  })

  it('opens no bell subscription when nobody has the bell on', async () => {
    notificationService.setNotifyPostsItems([])
    await notificationService.start(ME)
    await flush()

    expect(bellSubs()).toHaveLength(0)
  })
})
