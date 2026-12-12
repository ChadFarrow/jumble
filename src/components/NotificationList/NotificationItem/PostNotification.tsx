// Fork (ChadFarrow/jumble): a new note from a person with the bell on.
import { Event } from 'nostr-tools'
import { BellRing } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Notification from './Notification'

export function PostNotification({
  notification,
  isNew = false,
  onVisibilityChange
}: {
  notification: Event
  isNew?: boolean
  onVisibilityChange?: (isVisible: boolean) => void
}) {
  const { t } = useTranslation()

  return (
    <Notification
      notificationId={notification.id}
      icon={<BellRing size={24} className="text-sky-400" />}
      sender={notification.pubkey}
      sentAt={notification.created_at}
      targetEvent={notification}
      description={t('posted a new note')}
      isNew={isNew}
      showStats
      onVisibilityChange={onVisibilityChange}
    />
  )
}
