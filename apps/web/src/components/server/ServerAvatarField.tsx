import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UserAvatar } from '@/components/UserAvatar'
import { api } from '@/lib/api'
import { useMemberStore } from '@/stores/member.store'

export function ServerAvatarField({
  serverId,
  userId,
  username,
  avatarUrl,
  removable = Boolean(avatarUrl)
}: {
  serverId: string
  userId: string
  username: string
  avatarUrl: string | null
  removable?: boolean
}) {
  const { t } = useTranslation('nav')
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        className="relative rounded-full"
        aria-label={t('profilePicture')}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        <UserAvatar username={username} avatarUrl={avatarUrl} size="lg" />
      </button>
      <div className="min-w-0">
        <p className="text-sm text-gray-200">{t('profilePicture')}</p>
        {removable && (
          <button
            type="button"
            className="text-xs text-gray-500 hover:text-gray-300"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError(false)
              void api
                .deleteServerAvatar(serverId, userId)
                .then((profile) => useMemberStore.getState().updateServerProfile(serverId, userId, profile))
                .catch(() => setError(true))
                .finally(() => setBusy(false))
            }}
          >
            {t('profilePictureRemove')}
          </button>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-400">
            {t('profilePictureError')}
          </p>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setBusy(true)
          setError(false)
          void api
            .uploadServerAvatar(serverId, userId, file)
            .then((profile) => useMemberStore.getState().updateServerProfile(serverId, userId, profile))
            .catch(() => setError(true))
            .finally(() => setBusy(false))
        }}
      />
    </div>
  )
}
