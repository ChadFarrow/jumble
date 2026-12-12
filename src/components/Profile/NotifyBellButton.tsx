// Fork (ChadFarrow/jumble): the notification bell on a profile. On: this
// person's new notes show in the in-app Notifications list (never as a
// system notification).
import { Button } from '@/components/ui/button'
import { useNostr } from '@/providers/NostrProvider'
import { useNotifyPosts } from '@/providers/NotifyPostsProvider'
import { Bell, BellRing, Loader } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

export default function NotifyBellButton({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation()
  const { pubkey: accountPubkey, checkLogin } = useNostr()
  const { isNotifying, toggleNotify } = useNotifyPosts()
  const [updating, setUpdating] = useState(false)
  const on = isNotifying(pubkey)

  if (!accountPubkey || (pubkey && pubkey === accountPubkey)) return null

  const label = on ? t('Stop notifying me of new notes') : t('Notify me of new notes')

  const onToggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    checkLogin(async () => {
      setUpdating(true)
      try {
        const nowOn = await toggleNotify(pubkey)
        toast.success(
          nowOn
            ? t('You will see new notes from this person in Notifications')
            : t('Notifications for new notes turned off')
        )
      } catch (error) {
        toast.error(t('Failed to update notification bell') + ': ' + (error as Error).message)
      } finally {
        setUpdating(false)
      }
    })
  }

  return (
    <Button
      variant="secondary"
      size="icon"
      className="rounded-full"
      onClick={onToggle}
      disabled={updating}
      title={label}
      aria-label={label}
      aria-pressed={on}
      data-testid="notify-bell"
    >
      {updating ? (
        <Loader className="animate-spin" />
      ) : on ? (
        <BellRing className="fill-primary stroke-primary" />
      ) : (
        <Bell />
      )}
    </Button>
  )
}
