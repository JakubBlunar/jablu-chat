import type { FriendshipStatusResponse } from '@chat/shared'
import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContextMenuItem } from '@/components/ui/ContextMenu'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { applyFriendshipChange, openDirectMessage } from '@/components/user/userActions'
import { showToast } from '@/stores/toast.store'
import { useAuthStore } from '@/stores/auth.store'
import { useProfileCardStore } from '@/stores/profileCard.store'

const ServerProfileModal = lazy(() =>
  import('@/components/server/ServerProfileModal').then((m) => ({ default: m.ServerProfileModal }))
)

export function useUserMenuItems({
  userId,
  name,
  isBot = false,
  serverId = null
}: {
  userId: string
  name: string
  isBot?: boolean
  serverId?: string | null
}) {
  const { t } = useTranslation('profile')
  const isSelf = useAuthStore((s) => s.user?.id === userId)
  const status = useProfileCardStore((s) =>
    isSelf || isBot ? null : (s.cache.get(userId)?.friendshipStatus ?? null)
  )
  const [confirming, setConfirming] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  const preload = useCallback(() => {
    if (isSelf || isBot) return
    void useProfileCardStore.getState().load(userId, { isBot }).catch(() => {})
  }, [isBot, isSelf, userId])

  const commit = useCallback(
    async (current: FriendshipStatusResponse) => {
      setBusy(true)
      try {
        return await applyFriendshipChange(userId, current)
      } catch (error) {
        console.error('Could not update friendship', error)
        return null
      } finally {
        setBusy(false)
      }
    },
    [userId]
  )

  const message = useCallback(async () => {
    try {
      await openDirectMessage(userId)
    } catch (error) {
      const text = error instanceof Error ? error.message : ''
      showToast(t('dm.failed'), text.includes('friends') ? t('dm.friendsRequired') : t('dm.failed'))
    }
  }, [t, userId])

  const items: ContextMenuItem[] = []
  if (!isSelf) {
    items.push({ id: 'message', label: t('dm.message'), onSelect: () => void message() })
  }
  if (!isSelf && !isBot && status) {
    if (status.status === 'none') {
      items.push({ id: 'friend', label: t('friendship.addFriend'), onSelect: () => void commit(status) })
    } else if (status.status === 'pending_outgoing') {
      items.push({ id: 'friend', label: t('friendship.cancelRequest'), onSelect: () => void commit(status) })
    } else if (status.status === 'pending_incoming') {
      items.push({ id: 'friend', label: t('friendship.acceptRequest'), onSelect: () => void commit(status) })
    } else {
      items.push({
        id: 'friend',
        label: t('friendship.removeFriend'),
        danger: true,
        onSelect: () => setConfirming(true)
      })
    }
  }
  if (isSelf && serverId) {
    items.push({ id: 'edit-profile', label: t('editServerProfile'), onSelect: () => setEditing(true) })
  }

  const dialogs: ReactNode = (
    <>
      {confirming && status?.status === 'friends' && status.friendshipId && (
        <ConfirmDialog
          title={t('removeFriendTitle')}
          description={t('removeFriendDescription', { name })}
          confirmLabel={t('friendship.removeFriend')}
          cancelLabel={t('friendship.cancel')}
          busy={busy}
          onCancel={() => {
            if (!busy) setConfirming(false)
          }}
          onConfirm={() => {
            void commit(status).then((next) => {
              if (next) setConfirming(false)
            })
          }}
        />
      )}
      {editing && serverId && (
        <Suspense fallback={null}>
          <ServerProfileModal serverId={serverId} userId={userId} onClose={() => setEditing(false)} />
        </Suspense>
      )}
    </>
  )

  return { items, dialogs, preload }
}
