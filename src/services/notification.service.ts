import { compareEvents, getEventAuthorPubkey, sortEventsDesc } from '@/lib/event'
import { getNotificationSubscriptionFilters } from '@/lib/notification'
import { getDefaultRelayUrls } from '@/lib/relay'
import { mergeTimelines } from '@/lib/timeline'
import {
  getNotifyPostsSubscriptionSince,
  isWantedNotifyPost,
  TNotifyPostsItem
} from '@/lib/notify-posts'
import { TSubRequestFilter } from '@/types'
import dayjs from 'dayjs'
import { kinds, NostrEvent } from 'nostr-tools'
import client from './client.service'
import stuffStatsService from './stuff-stats.service'
import threadService from './thread.service'

export { NOTIFICATION_KINDS } from '@/lib/notification'

const SUBSCRIPTION_LIMIT = 100
// Fork: relays cannot leave out replies, so ask for more and keep the top-level
// notes, or a few people who reply a lot push the others' notes out.
const BELL_REQUEST_LIMIT = 300

class NotificationService {
  static instance: NotificationService

  private currentPubkey: string | null = null
  private events: NostrEvent[] = []
  private timelineKey: string | undefined
  private until: number | undefined
  private subscriptionCloser: (() => void) | null = null
  private startPromise: Promise<void> | null = null
  private initialLoading = false

  // Fork: notes of people with the bell on. They live apart from `events`,
  // so the mentions EOSE (which replaces `events`) and `loadMore` keep them,
  // and the bell subscription never holds the mentions list or its loading.
  private notifyPostsItems: TNotifyPostsItem[] = []
  private postEvents: NostrEvent[] = []
  private postsCloser: (() => void) | null = null
  private postsGeneration = 0
  private mergedEvents: NostrEvent[] | null = null

  private dataChangedListeners = new Set<() => void>()
  private newEventListeners = new Set<(event: NostrEvent) => void>()
  private loadingListeners = new Set<(loading: boolean) => void>()

  private constructor() {}

  static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService()
    }
    return NotificationService.instance
  }

  getEvents(): NostrEvent[] {
    if (this.postEvents.length === 0) return this.events
    if (!this.mergedEvents) {
      // Bell notes older than the loaded mentions wait for "load more", so the
      // list shows no gap between them.
      const until = this.until
      const posts =
        until === undefined ? this.postEvents : this.postEvents.filter((e) => e.created_at > until)
      this.mergedEvents = mergeTimelines([this.events, posts])
    }
    return this.mergedEvents
  }

  /** Fork: set who has the bell on. Restarts only the bell subscription. */
  setNotifyPostsItems(items: TNotifyPostsItem[]): void {
    const key = (list: TNotifyPostsItem[]) =>
      list
        .map((item) => `${item.pubkey}:${item.since}`)
        .sort()
        .join(',')
    if (key(items) === key(this.notifyPostsItems)) return
    this.notifyPostsItems = items
    if (this.currentPubkey) {
      void this.startPosts(this.currentPubkey)
    }
  }

  getInitialLoading(): boolean {
    return this.initialLoading
  }

  getUntil(): number | undefined {
    return this.until
  }

  hasMore(): boolean {
    return this.until !== undefined
  }

  onDataChanged(listener: () => void): () => void {
    this.dataChangedListeners.add(listener)
    return () => {
      this.dataChangedListeners.delete(listener)
    }
  }

  onNewEvent(listener: (event: NostrEvent) => void): () => void {
    this.newEventListeners.add(listener)
    return () => {
      this.newEventListeners.delete(listener)
    }
  }

  onLoadingChanged(listener: (loading: boolean) => void): () => void {
    this.loadingListeners.add(listener)
    return () => {
      this.loadingListeners.delete(listener)
    }
  }

  async start(pubkey: string): Promise<void> {
    if (this.currentPubkey === pubkey && (this.startPromise || this.subscriptionCloser)) {
      return this.startPromise ?? Promise.resolve()
    }
    this.stop()
    this.currentPubkey = pubkey

    void this.startPosts(pubkey)
    this.startPromise = this._start(pubkey)
    try {
      await this.startPromise
    } finally {
      this.startPromise = null
    }
  }

  stop(): void {
    if (this.subscriptionCloser) {
      this.subscriptionCloser()
      this.subscriptionCloser = null
    }
    this.stopPosts()
    this.postEvents = []
    this.currentPubkey = null
    this.events = []
    this.timelineKey = undefined
    this.until = undefined
    this.initialLoading = false
    this.emitDataChanged()
  }

  async restart(): Promise<void> {
    const pubkey = this.currentPubkey
    if (!pubkey) return
    if (this.subscriptionCloser) {
      this.subscriptionCloser()
      this.subscriptionCloser = null
    }
    this.events = []
    this.timelineKey = undefined
    this.until = undefined
    void this.startPosts(pubkey)
    await this._start(pubkey)
  }

  async loadMore(limit = SUBSCRIPTION_LIMIT): Promise<boolean> {
    if (!this.timelineKey || this.until === undefined) return false
    const newEvents = await client.loadMoreTimeline(this.timelineKey, this.until, limit)
    if (newEvents.length === 0) {
      this.until = undefined
      this.emitDataChanged()
      return false
    }

    const filtered = newEvents.filter((evt) => getEventAuthorPubkey(evt) !== this.currentPubkey)
    if (filtered.length > 0) {
      const idSet = new Set(this.events.map((e) => e.id))
      for (const evt of filtered) {
        if (!idSet.has(evt.id)) {
          this.events.push(evt)
          idSet.add(evt.id)
        }
      }
    }
    this.until = newEvents[newEvents.length - 1].created_at - 1
    this.emitDataChanged()
    return true
  }

  private async _start(pubkey: string): Promise<void> {
    this.initialLoading = true
    this.emitLoadingChanged()

    const filters = getNotificationSubscriptionFilters(pubkey).map((filter) => ({
      ...filter,
      limit: SUBSCRIPTION_LIMIT
    }))

    try {
      const cached = await client.getEventsFromIndexed(filters, SUBSCRIPTION_LIMIT)
      const stored = sortEventsDesc(
        cached.filter((event) => getEventAuthorPubkey(event) !== pubkey)
      )
      if (this.currentPubkey === pubkey && stored.length > 0) {
        this.events = stored
        this.emitDataChanged()
      }
    } catch {
      // ignore
    }

    let relays: string[]
    try {
      const relayList = await client.fetchRelayList(pubkey)
      relays = relayList.read.length > 0 ? relayList.read.slice(0, 5) : getDefaultRelayUrls()
    } catch {
      relays = getDefaultRelayUrls()
    }

    if (this.currentPubkey !== pubkey) return

    const { closer, timelineKey } = await client.subscribeTimeline(
      filters.map((filter) => ({ urls: relays, filter })),
      {
        onEvents: (events, eosed) => {
          if (this.currentPubkey !== pubkey) return
          const filteredEvents = events.filter((evt) => getEventAuthorPubkey(evt) !== pubkey)
          if (!eosed) {
            // Fork: show each relay's events when that relay answers, so one slow or
            // dead read relay does not hold back the list (up to the 10 s EOSE
            // timeout). A union with what is shown, so the saved notifications stay;
            // loading and `until` still wait for the last relay below.
            // Each call carries every event so far (on restart, the whole replayed
            // timeline), so cap it and keep only events not shown yet.
            const known = new Set(this.events.map((e) => e.id))
            const fresh = filteredEvents
              .slice(0, SUBSCRIPTION_LIMIT)
              .filter((evt) => !known.has(evt.id))
            if (fresh.length === 0) return
            this.events = mergeTimelines([fresh, this.events])
            threadService.addRepliesToThread(fresh)
            stuffStatsService.updateStuffStatsByEvents(fresh)
            this.emitDataChanged()
            return
          }
          if (eosed) {
            const filteredEvents = events.filter((evt) => getEventAuthorPubkey(evt) !== pubkey)
            this.events = this.mergeWithStored(filteredEvents)
            this.until = events.length > 0 ? events[events.length - 1].created_at - 1 : undefined
            this.initialLoading = false
            threadService.addRepliesToThread(filteredEvents)
            stuffStatsService.updateStuffStatsByEvents(filteredEvents)
            this.emitLoadingChanged()
            this.emitDataChanged()
          }
        },
        onNew: (event) => {
          if (this.currentPubkey !== pubkey) return
          if (getEventAuthorPubkey(event) === pubkey) return
          this.handleNewEvent(event)
          threadService.addRepliesToThread([event])
          stuffStatsService.updateStuffStatsByEvents([event])
        }
      },
      // Fork: partialResults, so the first relay's answer shows at once (the
      // #p and #P sub-requests would otherwise wait for each other).
      { needSaveToDb: true, partialResults: true }
    )

    if (this.currentPubkey !== pubkey) {
      closer()
      return
    }
    this.timelineKey = timelineKey
    this.subscriptionCloser = closer
  }

  private stopPosts(): void {
    this.postsGeneration++
    if (this.postsCloser) {
      this.postsCloser()
      this.postsCloser = null
    }
  }

  private async startPosts(pubkey: string): Promise<void> {
    this.stopPosts()
    const generation = this.postsGeneration
    const isCurrent = () => this.postsGeneration === generation && this.currentPubkey === pubkey
    const items = this.notifyPostsItems
    const sinceByPubkey = new Map(items.map((item) => [item.pubkey, item.since]))
    const keep = (evt: NostrEvent) => isWantedNotifyPost(evt, sinceByPubkey, pubkey)

    // Drop notes of people whose bell went off; keep the rest on screen.
    this.postEvents = this.postEvents.filter(keep)
    this.emitDataChanged()
    if (items.length === 0) return

    const filter = {
      authors: items.map((item) => item.pubkey),
      kinds: [kinds.ShortTextNote],
      since: getNotifyPostsSubscriptionSince(items, dayjs().unix()),
      limit: BELL_REQUEST_LIMIT
    }

    try {
      const stored = (await client.getEventsFromIndexed(filter)).filter(keep)
      if (!isCurrent()) return
      this.addPostEvents(stored)
    } catch {
      // ignore
    }

    let subRequests: { urls: string[]; filter: { authors?: string[] } }[]
    try {
      // The outbox relays of the belled people, as the pinned feed does.
      subRequests = await client.generateSubRequestsForPubkeys(filter.authors, pubkey)
    } catch {
      subRequests = [{ urls: getDefaultRelayUrls(), filter: { authors: filter.authors } }]
    }
    if (!isCurrent()) return

    const { closer } = await client.subscribeTimeline(
      subRequests.map(({ urls, filter: subFilter }) => ({
        urls,
        // TSubRequestFilter leaves out `since`, but _subscribeTimeline passes it on
        // (and replaces it with a newer one from its own cache).
        filter: {
          ...subFilter,
          kinds: filter.kinds,
          since: filter.since,
          limit: filter.limit
        } as TSubRequestFilter
      })),
      {
        // Each call carries every event so far; addPostEvents keeps only new ones.
        onEvents: (events) => {
          if (!isCurrent()) return
          this.addPostEvents(events.filter(keep))
        },
        onNew: (event) => {
          if (!isCurrent() || !keep(event)) return
          // Not emitNewEvent: that feeds system notifications, and the bell is in-app only.
          this.addPostEvents([event])
        }
      },
      { needSaveToDb: true }
    )
    if (!isCurrent()) {
      closer()
      return
    }
    this.postsCloser = closer
  }

  private addPostEvents(events: NostrEvent[]): void {
    if (events.length === 0) return
    const known = new Set(this.postEvents.map((e) => e.id))
    const fresh = events.filter((evt) => !known.has(evt.id))
    if (fresh.length === 0) return
    this.postEvents = mergeTimelines(
      [this.postEvents, [...fresh].sort((a, b) => compareEvents(b, a))],
      SUBSCRIPTION_LIMIT
    )
    this.emitDataChanged()
  }

  private handleNewEvent(event: NostrEvent): void {
    const idx = this.events.findIndex((e) => compareEvents(e, event) <= 0)
    if (idx !== -1 && this.events[idx].id === event.id) {
      return
    }
    if (idx === -1) {
      this.events = [...this.events, event]
    } else {
      this.events = [...this.events.slice(0, idx), event, ...this.events.slice(idx)]
    }
    this.emitNewEvent(event)
  }

  private mergeWithStored(liveEvents: NostrEvent[]): NostrEvent[] {
    const cachedFromInitialRead = this.events
    if (cachedFromInitialRead.length === 0) return liveEvents
    if (liveEvents.length === 0) return cachedFromInitialRead

    const idSet = new Set(liveEvents.map((e) => e.id))
    const oldestLive = liveEvents[liveEvents.length - 1].created_at
    const supplemental = cachedFromInitialRead.filter((evt) => {
      if (idSet.has(evt.id)) return false
      idSet.add(evt.id)
      return true
    })
    if (supplemental.length === 0) return liveEvents
    if (supplemental[0].created_at < oldestLive - 1) return liveEvents
    return mergeTimelines([liveEvents, supplemental])
  }

  private emitDataChanged(): void {
    this.mergedEvents = null
    for (const listener of this.dataChangedListeners) {
      listener()
    }
  }

  private emitNewEvent(event: NostrEvent): void {
    for (const listener of this.newEventListeners) {
      listener(event)
    }
    this.emitDataChanged()
  }

  private emitLoadingChanged(): void {
    for (const listener of this.loadingListeners) {
      listener(this.initialLoading)
    }
  }
}

const notificationService = NotificationService.getInstance()
export default notificationService
