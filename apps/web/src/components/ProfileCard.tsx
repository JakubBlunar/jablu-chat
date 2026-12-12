import type { FriendshipStatusResponse, UserStatus } from '@chat/shared'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { RoleBadge } from '@/components/ui/RoleBadge'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { ServerProfileModal } from '@/components/server/ServerProfileModal'
import { applyFriendshipChange } from '@/components/user/userActions'
import { UserAvatar } from '@/components/UserAvatar'
import { ActivityLine } from '@/components/user/ActivityLine'
import { resolveMediaUrl } from '@/lib/api'
import { getAppIntlLocale } from '@/lib/format-time'
import { useActivityStore } from '@/stores/activity.store'
import { useProfileCardStore } from '@/stores/profileCard.store'
import { useAppNavigate } from '@/hooks/useAppNavigate'
import { useIsMobile } from '@/hooks/useMobile'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { api } from '@/lib/api'
import { getSocket } from '@/lib/socket'
import { useAuthStore } from '@/stores/auth.store'
import { useDmStore } from '@/stores/dm.store'
import { useMemberStore } from '@/stores/member.store'
import { useServerStore } from '@/stores/server.store'
import { useVoiceConnectionStore } from '@/stores/voice-connection.store'
import { useVoiceStore } from '@/stores/voice.store'
import { useServerDisplayName } from '@/lib/serverProfile'

export type ProfileCardUser = {
  id: string
  serverId?: string
  username: string
  displayName?: string | null
  avatarUrl?: string | null
  bio?: string | null
  isBot?: boolean
  status: UserStatus
  customStatus?: string | null
  joinedAt?: string
  role?: string
  roleName?: string | null
  roleColor?: string | null
}

function formatDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(getAppIntlLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  })
}

type ProfileCardProps = {
  user: ProfileCardUser
  onClose: () => void
  anchorRect: DOMRect | null
}

export function ProfileCard(props: ProfileCardProps) {
  const isMobile = useIsMobile()
  return <ProfileCardPopup key={`${props.user.id}:${isMobile}`} {...props} isMobile={isMobile} />
}

function ProfileCardPopup({ user, onClose, anchorRect, isMobile }: ProfileCardProps & { isMobile: boolean }) {
  const profileName = useServerDisplayName(user, user.serverId)
  const cardRef = useRef<HTMLDivElement>(null)
  const [contentReady, setContentReady] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [covered, setCovered] = useState(false)
  const visible = contentReady && position !== null
  const handleContentReady = useCallback(() => setContentReady(true), [])
  useFocusTrap(cardRef, !isMobile && visible && !covered, onClose)

  useLayoutEffect(() => {
    if (isMobile || !contentReady) return
    const card = cardRef.current
    if (!card) return

    const updatePosition = () => {
      const gap = 8
      const { width, height } = card.getBoundingClientRect()
      const maxLeft = Math.max(gap, window.innerWidth - width - gap)
      const maxTop = Math.max(gap, window.innerHeight - height - gap)
      let left = (window.innerWidth - width) / 2
      let top = (window.innerHeight - height) / 2

      if (anchorRect) {
        if (window.innerWidth - anchorRect.right - gap * 2 >= width) {
          left = anchorRect.right + gap
        } else if (anchorRect.left - gap * 2 >= width) {
          left = anchorRect.left - width - gap
        }
        top = anchorRect.top + height <= window.innerHeight - gap ? anchorRect.top : anchorRect.bottom - height
      }

      left = Math.max(gap, Math.min(left, maxLeft))
      top = Math.max(gap, Math.min(top, maxTop))
      setPosition((previous) => (previous?.left === left && previous.top === top ? previous : { left, top }))
    }

    updatePosition()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(updatePosition)
    observer?.observe(card)
    window.addEventListener('resize', updatePosition)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updatePosition)
    }
  }, [anchorRect, isMobile, contentReady])

  useEffect(() => {
    if (isMobile) return
    const handlePointerDown = (e: PointerEvent) => {
      if (covered) return
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (covered) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose, isMobile, covered])

  if (isMobile) {
    return createPortal(
      <ModalOverlay
        onClose={onClose}
        zIndex="z-[110]"
        maxWidth="max-w-[320px]"
        noPadding
        className="max-h-[80vh] overflow-y-auto overflow-x-hidden"
      >
        <div ref={cardRef}>
          <ProfileCardContent user={user} onClose={onClose} onCoverChange={setCovered} />
        </div>
      </ModalOverlay>,
      document.body
    )
  }

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-modal="true"
      aria-label={profileName}
      aria-busy={!contentReady}
      style={{ left: position?.left ?? 8, top: position?.top ?? 8, visibility: visible ? 'visible' : 'hidden' }}
      className="fixed z-[90] max-h-[calc(100dvh-16px)] w-[300px] max-w-[calc(100vw-16px)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-lg bg-surface-overlay shadow-2xl ring-1 ring-black/30"
    >
      <ProfileCardContent user={user} onClose={onClose} onReady={handleContentReady} onCoverChange={setCovered} />
    </div>,
    document.body
  )
}

type MutualServer = {
  id: string
  name: string
  iconUrl: string | null
}

type MutualFriend = {
  id: string
  username: string
  displayName: string | null
  avatarUrl: string | null
  status: string
}

type XpProgress = Awaited<ReturnType<typeof api.getMemberXpProgress>>

function ProfileCardContent({
  user,
  onClose,
  onReady,
  onCoverChange
}: {
  user: ProfileCardUser
  onClose: () => void
  onReady?: () => void
  onCoverChange: (covered: boolean) => void
}) {
  const { t: tChat } = useTranslation('chat')
  const { t: tProfile } = useTranslation('profile')
  const currentUserId = useAuthStore((s) => s.user?.id)
  const displayName = useServerDisplayName(user, user.serverId)
  const serverProfile = useMemberStore((s) =>
    user.serverId ? s.members.find((m) => m.serverId === user.serverId && m.userId === user.id) : undefined
  )
  const serverBio = serverProfile?.bio
  const avatarUrl = serverProfile?.avatarUrl || user.avatarUrl
  const { t: tNav } = useTranslation('nav')
  const currentServerId = useServerStore((s) => s.currentServerId)
  const currentServer = useServerStore((s) =>
    s.currentServerId ? (s.servers.find((sv) => sv.id === s.currentServerId) ?? null) : null
  )
  const adminRole = useMemberStore((s) => {
    if (!currentServerId) return null
    const member = s.members.find((m) => m.userId === user.id && m.serverId === currentServerId)
    const roles = (member?.roles ?? []).filter((r) => !r.isDefault && r.isAdmin)
    if (roles.length === 0) return null
    return roles.reduce((a, b) => (a.position > b.position ? a : b))
  })
  const [mutualServers, setMutualServers] = useState<MutualServer[]>([])
  const [mutualFriends, setMutualFriends] = useState<MutualFriend[]>([])
  const friendshipStatus = useProfileCardStore((s) =>
    user.isBot || user.id === currentUserId ? null : (s.cache.get(user.id)?.friendshipStatus ?? null)
  )
  const [canDm, setCanDm] = useState<boolean | null>(null)
  const [progress, setProgress] = useState<XpProgress | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const dmRequest = useRef({ version: 0 })
  const activity = useActivityStore((s) => s.activities.get(user.id))
  const { goToChannel } = useAppNavigate()

  const refreshCanDm = useCallback(async () => {
    const requestState = dmRequest.current
    const request = ++requestState.version
    const result = await api.canDmUser(user.id)
    if (request === requestState.version) setCanDm(result.allowed)
  }, [user.id])

  useEffect(() => {
    let cancelled = false
    const requestState = dmRequest.current
    const requests: Promise<void>[] = []
    setLoadFailed(false)

    if (user.id !== currentUserId) {
      const cached = useProfileCardStore.getState().peek(user.id)
      if (cached) {
        setMutualServers(cached.mutualServers)
        setMutualFriends(cached.mutualFriends)
      }
      requests.push(
        (async () => {
          const request = useProfileCardStore.getState().load(user.id, { isBot: user.isBot })
          const detail = await (useProfileCardStore.getState().inflight.get(user.id) ?? request)
          if (cancelled) return
          setMutualServers(detail.mutualServers)
          setMutualFriends(detail.mutualFriends)
        })(),
        refreshCanDm()
      )
    }

    if (currentServer?.xpEnabled) {
      requests.push(
        api.getMemberXpProgress(currentServer.id, user.id).then((result) => {
          if (!cancelled) setProgress(result)
        })
      )
    } else {
      setProgress(null)
    }

    if (requests.length === 0) {
      onReady?.()
    } else {
      void Promise.allSettled(requests).then((results) => {
        if (cancelled) return
        const failures = results.filter((result) => result.status === 'rejected')
        for (const failure of failures) console.error('Could not load profile content', failure.reason)
        setLoadFailed(failures.length > 0)
        onReady?.()
      })
    }

    return () => {
      cancelled = true
      requestState.version++
    }
  }, [user.id, user.isBot, currentUserId, currentServer?.id, currentServer?.xpEnabled, onReady, refreshCanDm])

  const handleFriendshipStatusChange = useCallback(
    (status: FriendshipStatusResponse) => {
      useProfileCardStore.getState().patchFriendship(user.id, status)
      setCanDm(null)
      void refreshCanDm().catch((error: unknown) => {
        console.error('Could not refresh direct-message permissions', error)
        setLoadFailed(true)
      })
    },
    [refreshCanDm, user.id]
  )

  return (
    <>
      <div className="h-16 bg-primary" />

      <div className="px-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="-mt-8">
            <div className="inline-block rounded-full border-[5px] border-surface-overlay">
              <UserAvatar username={user.username} avatarUrl={avatarUrl} size="lg" showStatus status={user.status} />
            </div>
          </div>
          {(progress || friendshipStatus || (user.id === currentUserId && user.serverId)) && (
            <div className="mt-2 flex shrink-0 items-center gap-1.5">
              {currentServer?.xpEnabled && progress && (
                <span className="flex h-8 items-center rounded-full bg-white/10 px-2.5 text-xs font-semibold text-white">
                  {tProfile('levelLabel', { level: progress.level })}
                </span>
              )}
              <FriendIconButton
                userId={user.id}
                name={displayName ?? user.username}
                status={friendshipStatus}
                onStatusChange={handleFriendshipStatusChange}
                onCoverChange={onCoverChange}
              />
              {user.id === currentUserId && user.serverId && (
                <EditServerProfileButton serverId={user.serverId} userId={user.id} onCoverChange={onCoverChange} />
              )}
            </div>
          )}
        </div>

        <div className="mt-1 flex items-center gap-2">
          <h3 className="text-lg font-bold text-white">{displayName}</h3>
          {user.isBot && (
            <span className="rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
              {tProfile('bot')}
            </span>
          )}
          {adminRole && <RoleBadge name={adminRole.name} color={adminRole.color} size="sm" showDot={false} />}
        </div>

        {displayName !== user.username && (
          <p className="text-xs text-gray-400">@{user.username}</p>
        )}
        <p className="text-xs text-gray-400">{tProfile(`status.${user.status}`)}</p>
        {user.customStatus && <p className="mt-0.5 text-xs text-gray-300 italic">{user.customStatus}</p>}

        {activity && (
          <div className="mt-3 rounded-md bg-black/20 p-2.5">
            <SectionHeading className="mb-1.5">
              {activity.kind === 'music'
                ? tProfile('activity.listeningToSpotify')
                : tProfile('activity.playingGame')}
            </SectionHeading>
            <ActivityLine activity={activity} variant="card" />
          </div>
        )}

        <div className="my-3 border-t border-white/10" />

        {serverProfile?.sentence && (
          <p className="mb-3 text-sm text-gray-100">{serverProfile.sentence}</p>
        )}
        {serverProfile?.note && (
          <div className="mb-3">
            <SectionHeading className="mb-0.5">{tNav('profileNote')}</SectionHeading>
            <p className="whitespace-pre-wrap break-words text-sm text-gray-200">{serverProfile.note}</p>
          </div>
        )}
        {serverProfile?.timezone && (
          <div className="mb-3">
            <SectionHeading className="mb-0.5">{tNav('profileTimezone')}</SectionHeading>
            <p className="text-sm text-gray-200">{serverProfile.timezone}</p>
          </div>
        )}
        {serverBio && (
          <div className="mb-3">
            <SectionHeading className="mb-0.5">{tNav('profileDescription')}</SectionHeading>
            <p className="whitespace-pre-wrap break-words text-sm text-gray-200">{serverBio}</p>
          </div>
        )}

        {user.bio && (
          <div className="mb-3">
            <SectionHeading className="mb-0.5">{tProfile('aboutMe')}</SectionHeading>
            <p className="whitespace-pre-wrap text-sm text-gray-200">{user.bio}</p>
          </div>
        )}

        {user.joinedAt && (
          <div className="mb-3">
            <SectionHeading className="mb-0.5">{tProfile('memberSince')}</SectionHeading>
            <p className="text-sm text-gray-200">{formatDate(user.joinedAt)}</p>
          </div>
        )}

        {mutualFriends.length > 0 && (
          <div className="mb-3">
            <SectionHeading className="mb-1">{tProfile('mutualFriends', { count: mutualFriends.length })}</SectionHeading>
            <div className="flex flex-wrap gap-1.5">
              {mutualFriends.slice(0, 8).map((f) => (
                <div
                  key={f.id}
                  className="flex items-center gap-1.5 rounded-full bg-white/5 px-2 py-1"
                  title={f.displayName ?? f.username}
                >
                  <UserAvatar username={f.username} avatarUrl={f.avatarUrl} size="sm" />
                  <span className="max-w-[80px] truncate text-xs text-gray-300">{f.displayName ?? f.username}</span>
                </div>
              ))}
              {mutualFriends.length > 8 && (
                <span className="flex items-center px-1.5 text-xs text-gray-500">
                  {tProfile('more', { count: mutualFriends.length - 8 })}
                </span>
              )}
            </div>
          </div>
        )}

        {mutualServers.length > 0 && (
          <div className="mb-3">
            <SectionHeading className="mb-1">{tProfile('mutualServers', { count: mutualServers.length })}</SectionHeading>
            <div className="space-y-0.5">
              {mutualServers.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    void goToChannel(s.id)
                    onClose()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left transition hover:bg-white/5"
                >
                  <ServerIcon name={s.name} iconUrl={s.iconUrl} />
                  <span className="min-w-0 truncate text-sm text-gray-200">{s.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <RoleBadges userId={user.id} />
        <VoiceVolumeSlider userId={user.id} />
        {loadFailed && (
          <p role="alert" className="mb-3 text-xs text-red-400">
            {tChat('profileLoadFailed')}
          </p>
        )}
        <SendDmButton userId={user.id} onClose={onClose} canDm={canDm} />
      </div>
    </>
  )
}

function ServerIcon({ name, iconUrl }: { name: string; iconUrl: string | null }) {
  if (iconUrl) {
    return <img src={resolveMediaUrl(iconUrl)} alt={name} className="h-5 w-5 shrink-0 rounded-full object-cover" />
  }
  return (
    <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/30 text-[10px] font-bold text-white">
      {name.charAt(0).toUpperCase()}
    </div>
  )
}

function VoiceVolumeSlider({ userId }: { userId: string }) {
  const { t } = useTranslation('profile')
  const currentUserId = useAuthStore((s) => s.user?.id)
  const currentChannelId = useVoiceConnectionStore((s) => s.currentChannelId)
  const voiceParticipants = useVoiceStore((s) => s.participants)
  const volume = useVoiceConnectionStore((s) => s.volumeOverrides[userId] ?? 100)
  const setVolumeOverride = useVoiceConnectionStore((s) => s.setVolumeOverride)

  if (!currentChannelId || userId === currentUserId) return null

  const channelParticipants = voiceParticipants[currentChannelId]
  if (!channelParticipants?.some((p) => p.userId === userId)) return null

  return (
    <div className="mb-3">
      <SectionHeading className="mb-1">{t('voiceVolume')}</SectionHeading>
      <div className="flex items-center gap-3 rounded-md bg-surface-darkest px-3 py-2">
        <svg className="h-4 w-4 shrink-0 text-gray-400" viewBox="0 0 24 24" fill="currentColor">
          <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
        </svg>
        <input
          type="range"
          min={0}
          max={200}
          value={volume}
          onChange={(e) => setVolumeOverride(userId, Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-primary"
        />
        <span className="w-10 text-right text-xs tabular-nums text-gray-300">{volume}%</span>
      </div>
      {volume !== 100 && (
        <button
          type="button"
          onClick={() => setVolumeOverride(userId, 100)}
          className="mt-1 text-[11px] text-gray-500 transition hover:text-gray-300"
        >
          {t('resetVolume')}
        </button>
      )}
    </div>
  )
}

function HeaderIconButton({
  label,
  disabled,
  onClick,
  children,
  tone = 'text-gray-200'
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  tone?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/15 disabled:opacity-50 ${tone}`}
    >
      {children}
    </button>
  )
}

function FriendIconButton({
  userId,
  name,
  status,
  onStatusChange,
  onCoverChange
}: {
  userId: string
  name: string
  status: FriendshipStatusResponse | null
  onStatusChange: (s: FriendshipStatusResponse) => void
  onCoverChange: (covered: boolean) => void
}) {
  const { t } = useTranslation('profile')
  const currentUserId = useAuthStore((s) => s.user?.id)
  const [loading, setLoading] = useState(false)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (!confirming) return
    onCoverChange(true)
    return () => onCoverChange(false)
  }, [confirming, onCoverChange])

  const run = useCallback(async () => {
    if (!status) return
    setLoading(true)
    try {
      const next = await applyFriendshipChange(userId, status)
      if (next) onStatusChange(next)
      setConfirming(false)
    } catch (error) {
      console.error('Could not update friendship', error)
    } finally {
      setLoading(false)
    }
  }, [onStatusChange, status, userId])

  if (!status || userId === currentUserId) return null

  const action =
    status.status === 'friends'
      ? { label: t('friendship.removeFriend'), tone: 'text-green-400 hover:text-red-300', icon: <UserMinusIcon /> }
      : status.status === 'pending_outgoing'
        ? { label: t('friendship.cancelRequest'), tone: 'text-gray-300', icon: <UserXIcon /> }
        : status.status === 'pending_incoming'
          ? { label: t('friendship.acceptRequest'), tone: 'text-green-400', icon: <UserCheckIcon /> }
          : { label: t('friendship.addFriend'), tone: 'text-gray-200', icon: <UserPlusIcon /> }

  return (
    <>
      <HeaderIconButton
        label={action.label}
        disabled={loading}
        tone={action.tone}
        onClick={() => {
          if (status.status === 'friends') setConfirming(true)
          else void run()
        }}
      >
        {action.icon}
      </HeaderIconButton>
      {confirming && (
        <ConfirmDialog
          title={t('removeFriendTitle')}
          description={t('removeFriendDescription', { name })}
          confirmLabel={t('friendship.removeFriend')}
          cancelLabel={t('friendship.cancel')}
          busy={loading}
          onCancel={() => {
            if (!loading) setConfirming(false)
          }}
          onConfirm={() => void run()}
        />
      )}
    </>
  )
}

function EditServerProfileButton({
  serverId,
  userId,
  onCoverChange
}: {
  serverId: string
  userId: string
  onCoverChange: (covered: boolean) => void
}) {
  const { t } = useTranslation('profile')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    onCoverChange(true)
    return () => onCoverChange(false)
  }, [onCoverChange, open])

  return (
    <>
      <HeaderIconButton label={t('editServerProfile')} onClick={() => setOpen(true)}>
        <PencilIcon />
      </HeaderIconButton>
      {open && <ServerProfileModal serverId={serverId} userId={userId} onClose={() => setOpen(false)} />}
    </>
  )
}

function UserPlusIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M15 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
    </svg>
  )
}

function UserMinusIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M14 8c0-2.21-1.79-4-4-4S6 5.79 6 8s1.79 4 4 4 4-1.79 4-4zm3 2v2h6v-2h-6zM2 18v2h12v-2c0-2.66-4-4-6-4s-6 1.34-6 4z" />
    </svg>
  )
}

function UserCheckIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M9 12.75 11.25 15 15 9.75M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm6 8v-1.2c0-2-4-3.3-6-3.3-.7 0-1.5.1-2.2.3L9 13.5 7.2 15.8C5.5 16.4 4 17.5 4 18.8V20h17Z" />
    </svg>
  )
}

function UserXIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-1.2 6.2L16 16.4l1.4-1.4L15.2 12.8 17.4 10.6 16 9.2l-2.2 2.2L11.6 9.2 10.2 10.6l2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2ZM4 20v-1.2C4 16.4 7.1 15 10 15c.5 0 1 .1 1.5.1l1.6 1.6c-.9.2-2 .3-3.1.3-2.7 0-8 1.3-8 4V22h8.2l-1.5-1.5H4V20Z" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
    </svg>
  )
}

function SendDmButton({ userId, onClose, canDm }: { userId: string; onClose: () => void; canDm: boolean | null }) {
  const { t } = useTranslation('profile')
  const currentUserId = useAuthStore((s) => s.user?.id)
  const { goToDm } = useAppNavigate()
  const addOrUpdateConv = useDmStore((s) => s.addOrUpdateConversation)
  const [loading, setLoading] = useState(false)
  const [dmError, setDmError] = useState<string | null>(null)

  const handleClick = useCallback(async () => {
    if (!userId || userId === currentUserId) return
    setLoading(true)
    setDmError(null)
    try {
      const conv = await api.createDm(userId)
      addOrUpdateConv(conv)
      const socket = getSocket()
      if (socket?.connected) {
        socket.emit('dm:join', { conversationId: conv.id })
      }
      goToDm(conv.id)
      onClose()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : ''
      setDmError(msg.includes('friends') ? t('dm.friendsRequired') : t('dm.failed'))
    } finally {
      setLoading(false)
    }
  }, [userId, currentUserId, addOrUpdateConv, goToDm, onClose, t])

  if (userId === currentUserId) return null

  if (canDm === false) {
    return (
      <div className="mt-3">
        <p className="text-xs text-gray-500">{t('dm.friendsRequired')}</p>
      </div>
    )
  }

  return (
    <div className="mt-3">
      {dmError && <p className="mb-1.5 text-xs text-red-400">{dmError}</p>}
      <button
        type="button"
        disabled={loading || canDm === null}
        onClick={handleClick}
        className="w-full rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-text transition hover:bg-primary-hover disabled:opacity-50"
      >
        {loading ? t('dm.opening') : t('dm.message')}
      </button>
    </div>
  )
}

function RoleBadges({ userId }: { userId: string }) {
  const { t } = useTranslation('profile')
  const currentServerId = useServerStore((s) => s.currentServerId)
  const member = useMemberStore((s) => s.members.find((m) => m.userId === userId && m.serverId === currentServerId))

  if (!currentServerId) return null

  const roles = (member?.roles ?? []).filter((r) => !r.isDefault)
  if (roles.length === 0) return null

  return (
    <div className="mb-3">
      <SectionHeading className="mb-1">{t('roles')}</SectionHeading>
      <div className="flex flex-wrap gap-1">
        {roles.map((role) => (
          <RoleBadge key={role.id} name={role.name} color={role.color} size="md" />
        ))}
      </div>
    </div>
  )
}

