// Fork (ChadFarrow/jumble): who has the notification bell on.
// See src/lib/notify-posts.ts for the storage format.
import { getLatestEvent } from '@/lib/event'
import {
  NOTIFY_POSTS_D_TAG,
  parseNotifyPostsPlaintext,
  readNotifyPostsCache,
  serializeNotifyPostsItems,
  TNotifyPostsList,
  toggleNotifyPostsItem,
  writeNotifyPostsCache
} from '@/lib/notify-posts'
import { getDefaultRelayUrls } from '@/lib/relay'
import client from '@/services/client.service'
import notificationService from '@/services/notification.service'
import dayjs from 'dayjs'
import { kinds } from 'nostr-tools'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNostr } from './NostrProvider'

type TNotifyPostsContext = {
  isNotifying: (pubkey: string) => boolean
  toggleNotify: (pubkey: string) => Promise<boolean>
}

const NotifyPostsContext = createContext<TNotifyPostsContext | undefined>(undefined)

export const useNotifyPosts = () => {
  const context = useContext(NotifyPostsContext)
  if (!context) {
    throw new Error('useNotifyPosts must be used within a NotifyPostsProvider')
  }
  return context
}

const EMPTY: TNotifyPostsList = { items: [], updatedAt: 0 }

export function NotifyPostsProvider({ children }: { children: React.ReactNode }) {
  const { pubkey: accountPubkey, signer, publish, nip44Encrypt, nip44Decrypt } = useNostr()
  const [list, setList] = useState<TNotifyPostsList>(EMPTY)
  const listRef = useRef<TNotifyPostsList>(EMPTY)
  const remoteLoadRef = useRef<Promise<void>>(Promise.resolve())
  const decryptRef = useRef(nip44Decrypt)
  decryptRef.current = nip44Decrypt

  const apply = useCallback((owner: string, next: TNotifyPostsList, save: boolean) => {
    listRef.current = next
    setList(next)
    notificationService.setNotifyPostsItems(next.items)
    if (save) writeNotifyPostsCache(owner, next)
  }, [])

  // The local copy first, so the bell subscription starts at once.
  useEffect(() => {
    if (!accountPubkey) {
      apply('', EMPTY, false)
      return
    }
    apply(accountPubkey, readNotifyPostsCache(accountPubkey) ?? EMPTY, false)
  }, [accountPubkey, apply])

  // Then the relay copy, which wins when it is newer. It needs the signer to decrypt.
  useEffect(() => {
    if (!accountPubkey || !signer) return
    let cancelled = false
    remoteLoadRef.current = (async () => {
      const relayList = await client.fetchRelayList(accountPubkey).catch(() => null)
      const relays = Array.from(
        new Set((relayList?.write ?? []).concat(getDefaultRelayUrls()))
      ).slice(0, 5)
      const events = await client.fetchEvents(relays, {
        kinds: [kinds.Application],
        authors: [accountPubkey],
        '#d': [NOTIFY_POSTS_D_TAG]
      })
      const latest = getLatestEvent(events.filter((e) => e.pubkey === accountPubkey))
      if (cancelled || !latest || latest.created_at <= listRef.current.updatedAt) return
      const plainText = await decryptRef.current(accountPubkey, latest.content)
      // An empty answer means the signer could not decrypt: keep what we have.
      if (cancelled || !plainText) return
      if (latest.created_at <= listRef.current.updatedAt) return
      apply(
        accountPubkey,
        { items: parseNotifyPostsPlaintext(plainText), updatedAt: latest.created_at },
        true
      )
    })().catch(() => {
      // ignore: the local copy stays
    })
    return () => {
      cancelled = true
    }
  }, [accountPubkey, signer, apply])

  const isNotifying = useCallback(
    (pubkey: string) => list.items.some((item) => item.pubkey === pubkey),
    [list]
  )

  const toggleNotify = useCallback(
    async (pubkey: string) => {
      if (!accountPubkey) throw new Error('You need to login first')
      // Do not overwrite a newer list from another device that is still loading.
      await remoteLoadRef.current
      const now = dayjs().unix()
      const current = listRef.current
      const items = toggleNotifyPostsItem(current.items, pubkey, now)
      const content = await nip44Encrypt(accountPubkey, serializeNotifyPostsItems(items))
      if (!content) throw new Error('Encryption failed')
      const event = await publish({
        kind: kinds.Application,
        content,
        tags: [['d', NOTIFY_POSTS_D_TAG]],
        created_at: Math.max(now, current.updatedAt + 1)
      })
      apply(accountPubkey, { items, updatedAt: event.created_at }, true)
      return items.some((item) => item.pubkey === pubkey)
    },
    [accountPubkey, nip44Encrypt, publish, apply]
  )

  const value = useMemo(() => ({ isNotifying, toggleNotify }), [isNotifying, toggleNotify])

  return <NotifyPostsContext.Provider value={value}>{children}</NotifyPostsContext.Provider>
}
