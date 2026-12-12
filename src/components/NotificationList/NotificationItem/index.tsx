import { ExtendedKind } from '@/constants'
import { isNotifyPostEvent } from '@/lib/notify-posts'
import { useNostr } from '@/providers/NostrProvider'
import { Event, kinds } from 'nostr-tools'
import { HighlightNotification } from './HighlightNotification'
import { MentionNotification } from './MentionNotification'
import { PollResponseNotification } from './PollResponseNotification'
import { PostNotification } from './PostNotification'
import { ReactionNotification } from './ReactionNotification'
import { RepostNotification } from './RepostNotification'
import { ZapNotification } from './ZapNotification'

export function NotificationItem({
  notification,
  isNew = false,
  onVisibilityChange
}: {
  notification: Event
  isNew?: boolean
  onVisibilityChange?: (isVisible: boolean) => void
}) {
  const { pubkey } = useNostr()
  if (notification.kind === kinds.Reaction) {
    return (
      <ReactionNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  // Fork: a new note from a person with the bell on.
  if (isNotifyPostEvent(notification, pubkey)) {
    return (
      <PostNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (
    notification.kind === kinds.ShortTextNote ||
    notification.kind === ExtendedKind.COMMENT ||
    notification.kind === ExtendedKind.VOICE_COMMENT ||
    notification.kind === ExtendedKind.POLL
  ) {
    return (
      <MentionNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Repost || notification.kind === kinds.GenericRepost) {
    return (
      <RepostNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Zap) {
    return (
      <ZapNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === ExtendedKind.POLL_RESPONSE) {
    return (
      <PollResponseNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Highlights) {
    return (
      <HighlightNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  return null
}
