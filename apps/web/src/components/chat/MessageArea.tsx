import type { Message } from '@chat/shared'
import { Suspense, lazy, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { DelayedRender } from '@/components/DelayedRender'
import { ProfileCard } from '@/components/ProfileCard'
import { MessageSurface } from '@/components/chat/MessageSurface'
import { UnifiedInput } from '@/components/chat/UnifiedInput'
import { PollCreator } from '@/components/chat/PollCreator'
import { PinnedPanel } from '@/components/chat/PinnedPanel'
import { ThreadPanel } from '@/components/chat/ThreadPanel'
import { ConversationInfoPanel, type ConversationInfoTab } from '@/components/dm/ConversationInfoPanel'
import { FriendsPage } from '@/components/dm/FriendsPage'
import { useIsMobile } from '@/hooks/useMobile'
import { getIsMobileDevice, getIsStandalone } from '@/hooks/usePwaInstall'
import { useHorizontalSwipe } from '@/hooks/useHorizontalSwipe'
import { startsDetailsDrawerSwipe } from '@/lib/horizontalGesture'
import { useChatPanelLayout } from '@/hooks/useChatPanelLayout'
import { ResponsivePanel } from '@/components/layout/ResponsivePanel'
import { PanelResizeHandle } from '@/components/layout/PanelResizeHandle'
import { useMessageStoreAdapter } from '@/hooks/useMessageStoreAdapter'
import { useAuthStore } from '@/stores/auth.store'
import { useChannelPermissionsStore } from '@/stores/channel-permissions.store'
import { useChannelStore } from '@/stores/channel.store'
import { useLayoutStore } from '@/stores/layout.store'
import { PANEL_LIMITS, useSettingsStore } from '@/stores/settings.store'
import { useMemberStore } from '@/stores/member.store'
import { memberDisplayName } from '@/lib/serverProfile'
import { usePermissions, Permission } from '@/hooks/usePermissions'
import { Permission as SharedPermission, hasPermission as hasPermFlag } from '@chat/shared'
import { useDmStore } from '@/stores/dm.store'
import { useGifStore } from '@/stores/gif.store'
import { useMessageStore } from '@/stores/message.store'
import { useReadStateStore } from '@/stores/readState.store'
import { useServerStore } from '@/stores/server.store'
import { useThreadStore } from '@/stores/thread.store'
import { useDraftReply } from '@/stores/draft.store'

import { useChannelAck } from '@/components/chat/hooks/useChannelAck'
import { useMessageScroll } from '@/components/chat/hooks/useMessageScroll'
import { useInboxAnchor } from '@/hooks/useInboxAnchor'
import { useInboxStore } from '@/stores/inbox.store'
import { useProfileCard } from '@/components/chat/hooks/useProfileCard'
import { usePinnedMessages } from '@/components/chat/hooks/usePinnedMessages'
import { useTypingIndicators, formatTyping } from '@/components/chat/hooks/useTypingIndicators'
import { useReadReceipts } from '@/components/chat/hooks/useReadReceipts'
import { useDmContext, dmMentionChannels } from '@/components/dm/hooks/useDmContext'

import { NotifBellMenu } from '@/components/channel/NotifBellMenu'
import { SearchBar } from '@/components/SearchBar'
const SearchDrawer = lazy(() => import('@/components/search/SearchDrawer').then((m) => ({ default: m.SearchDrawer })))
const EditChannelModal = lazy(() =>
  import('@/components/channel/EditChannelModal').then((m) => ({ default: m.EditChannelModal }))
)
import { ChannelNote } from '@/components/channel/ChannelNote'
import { ChannelInfoPanel } from '@/components/chat/ChannelInfoPanel'
import { ChannelInfoDrawer } from '@/components/chat/ChannelInfoDrawer'
import { TimeoutBanner } from '@/components/chat/TimeoutBanner'
import { DmCallButton } from '@/components/dm/DmCallButton'
import { DmCallInvitation } from '@/components/dm/DmCallInvitation'
import { DmCallLayout } from '@/components/dm/DmCallLayout'
import { useVoiceConnectionStore } from '@/stores/voice-connection.store'
import { CountBadge, IconButton, Spinner } from '@/components/ui'
import {
  AtIcon,
  HamburgerIcon,
  HashChannelIcon,
  MembersIcon,
  PinnedListIcon,
  SettingsCogIcon,
  SearchIcon
} from '@/components/chat/chatIcons'

/* ── MessageArea ── */

export interface MessageAreaProps {
  mode: 'channel' | 'dm'
  contextId: string | null
  memberSidebar?: React.ReactNode
  compactNavigation?: boolean
}

export function MessageArea({ mode, contextId, memberSidebar, compactNavigation = false }: MessageAreaProps) {
  const { t: tA11y } = useTranslation('a11y')
  const { t: tChat } = useTranslation('chat')
  const { t: tCommon } = useTranslation('common')
  const { t: tVoice } = useTranslation('voice')
  const isMobile = useIsMobile()
  const panels = useChatPanelLayout()
  const memberWidth = useSettingsStore((s) => s.panelWidths.members)
  const setPanelWidth = useSettingsStore((s) => s.setPanelWidth)
  const showNavButton = isMobile || compactNavigation
  const threadOpen = useThreadStore((s) => s.isOpen)
  const isDm = mode === 'dm'
  const viewingDmVoice = useVoiceConnectionStore(
    (s) => isDm && !!s.currentDmCallId && s.currentChannelId === contextId && s.viewingVoiceRoom
  )
  const [callChatOpen, setCallChatOpen] = useState(true)
  const callChatId = useId()
  const callChatVisible = viewingDmVoice && callChatOpen
  const store = useMessageStoreAdapter(mode, contextId)
  const { messages, isLoading, hasMore, hasNewer } = store
  const dmMessagesError = useDmStore((s) => (isDm ? s.messagesError : null))
  const channelMessagesError = useMessageStore((s) => (isDm ? null : s.messagesError))
  const messagesError = isDm ? dmMessagesError : channelMessagesError

  const userId = useAuthStore((s) => s.user?.id)

  const scroll = useMessageScroll(contextId, store, mode)
  useInboxAnchor(
    mode,
    contextId,
    null,
    scroll.scrollParentRef,
    !isLoading && !scroll.settling && !store.scrollToMessageId && !messagesError
  )
  const catchupReader = useInboxStore((s) => s.reader?.target.mode === mode && s.reader.target.contextId === contextId)
  const viewingVoiceRoom = useVoiceConnectionStore((s) => s.viewingVoiceRoom)
  useChannelAck(mode, contextId, {
    ready:
      !isLoading &&
      !hasNewer &&
      !scroll.settling &&
      !store.scrollToMessageId &&
      !messagesError &&
      (!viewingVoiceRoom || callChatVisible) &&
      store.getLoadedForId() === contextId,
    atBottom: scroll.atBottom,
    scrollParentRef: scroll.scrollParentRef,
    latestMessageId: messages.at(-1)?.id,
    callChatVisible
  })
  const unreadSnapshot = useReadStateStore((s) => {
    if (!contextId) return null
    const snap = isDm ? s.dmViewSnapshots.get(contextId) : s.channelViewSnapshots.get(contextId)
    if (snap) return snap
    const live = isDm ? s.dms.get(contextId) : s.channels.get(contextId)
    if (!live || live.unreadCount === 0 || !live.firstUnreadMessageId) return null
    return live
  })

  const handleJumpToUnread = useCallback(() => {
    if (unreadSnapshot?.firstUnreadMessageId) {
      scroll.handleJumpToMessage(unreadSnapshot.firstUnreadMessageId)
    }
  }, [unreadSnapshot?.firstUnreadMessageId, scroll])

  const handleMarkAsRead = useCallback(() => {
    if (!contextId) return
    if (catchupReader) {
      useInboxStore.getState().show()
      return
    }
    const rs = useReadStateStore.getState()
    if (isDm) {
      void rs.ackDm(contextId)
    } else {
      void rs.ackChannel(contextId)
    }
    scroll.stickToBottom()
  }, [isDm, contextId, scroll, catchupReader])

  const dm = useDmContext(isDm, userId)
  const { cardUser, cardRect, closeCard, handleUserClick, handleMentionClick } = useProfileCard(isDm, dm.currentConv)
  const typingNames = useTypingIndicators(isDm, contextId, userId)
  const { lastOwnMsg, seenByLabel } = useReadReceipts(isDm, contextId, dm.currentConv, userId, messages)

  const channelId = isDm ? null : contextId
  const dmConversationId = isDm ? contextId : null
  const pinned = usePinnedMessages(channelId, dmConversationId)

  const currentServerId = useServerStore((s) => s.currentServerId)
  const channelServer = useServerStore((s) =>
    s.currentServerId ? (s.servers.find((sv) => sv.id === s.currentServerId) ?? null) : null
  )
  const activeChannel = useChannelStore((s) => {
    if (isDm || !s.currentChannelId) return null
    const ch = s.channels.find((c) => c.id === s.currentChannelId)
    if (!ch || ch.serverId !== currentServerId) return null
    return ch
  })

  const [editingChannel, setEditingChannel] = useState(false)
  const { has: hasPerm } = usePermissions(isDm ? null : currentServerId)
  const isAdminOrOwner = hasPerm(Permission.MANAGE_SERVER)

  const channelPerms = useChannelPermissionsStore((s) => (contextId ? (s.permissionsMap[contextId] ?? null) : null))
  const canSend = isDm || channelPerms === null ? true : hasPermFlag(channelPerms, SharedPermission.SEND_MESSAGES)

  const { mutedUntil, mutedReason, mutedById } = useMemberStore(
    useShallow((s) => {
      const member = isDm ? undefined : s.members.find((m) => m.userId === userId && m.serverId === currentServerId)
      return { mutedUntil: member?.mutedUntil, mutedReason: member?.mutedReason, mutedById: member?.mutedById }
    })
  )
  const isMuted = !!mutedUntil && new Date(mutedUntil) > new Date()

  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    if (threadOpen) {
      setSearchOpen(false)
      useLayoutStore.getState().closeChannelInfoDrawer()
    }
  }, [threadOpen])
  const [searchQuery, setSearchQuery] = useState('')
  const [showPollCreator, setShowPollCreator] = useState(false)
  const [commandToast, setCommandToast] = useState<string | null>(null)
  const [channelInfoOpen, setChannelInfoOpen] = useState(false)
  const [dmSheetOpen, setDmSheetOpen] = useState(false)
  const [dmInfoTab, setDmInfoTab] = useState<ConversationInfoTab>('details')
  const mobilePwa = isMobile && getIsMobileDevice() && getIsStandalone()
  const edgeEnabled = mobilePwa && !searchOpen && (isDm
    ? !!dm.currentConv && !dmSheetOpen
    : !!activeChannel && !!channelServer && !threadOpen && !channelInfoOpen)
  const dropZoneRef = useRef<HTMLDivElement>(null)
  const detailsSwipe = useHorizontalSwipe('left', () => {
    if (isDm) {
      setDmInfoTab('details')
      setDmSheetOpen(true)
    } else setChannelInfoOpen(true)
  }, {
    startsAtEdge: (event) => startsDetailsDrawerSwipe(event.target, event.touches[0].clientX),
    preventBrowserPan: edgeEnabled,
    elementRef: dropZoneRef
  })
  const { pinnedOpen, setPinnedOpen } = pinned

  useEffect(() => {
    if (isDm && pinnedOpen) {
      setDmInfoTab('pins')
      setDmSheetOpen(true)
      setSearchOpen(false)
      setPinnedOpen(false)
    }
  }, [isDm, pinnedOpen, setPinnedOpen])

  const [replyTarget, setReplyTarget] = useDraftReply(mode, contextId)

  const channelInfoDrawerOpen = useLayoutStore((s) => s.channelInfoDrawerOpen)

  useEffect(() => {
    setChannelInfoOpen(false)
    setDmSheetOpen(false)
    useLayoutStore.getState().closeChannelInfoDrawer()
  }, [contextId])

  const handleReply = useCallback(
    (msg: Message) => {
      const member = isDm
        ? undefined
        : useMemberStore
            .getState()
            .members.find((m) => m.userId === msg.authorId && m.serverId === useServerStore.getState().currentServerId)
      setReplyTarget({
        id: msg.id,
        content: msg.content,
        authorName: member
          ? memberDisplayName(member)
          : (msg.author?.displayName ?? msg.author?.username ?? tChat('deletedUser'))
      })
    },
    [tChat, setReplyTarget, isDm]
  )

  const gifEnabled = useGifStore((s) => s.enabled)

  const channelRefsRef = useRef(dm.channelRefs)
  channelRefsRef.current = dm.channelRefs

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    },
    []
  )
  const scheduleToastDismiss = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setCommandToast(null), 3000)
  }, [])

  const handleNick = useCallback(
    async (args?: string) => {
      const name = args?.trim()
      const serverId = isDm ? null : useServerStore.getState().currentServerId
      if (!serverId || !userId) {
        setCommandToast(tChat('commandNickServerOnly'))
        scheduleToastDismiss()
        return
      }
      if (!name) {
        setCommandToast(tChat('commandNickUsage'))
        scheduleToastDismiss()
        return
      }
      if (name.length > 32) {
        setCommandToast(tChat('commandNickLength'))
        scheduleToastDismiss()
        return
      }
      try {
        await useMemberStore.getState().saveServerProfile(serverId, userId, { displayName: name })
        setCommandToast(tChat('commandNickSuccess', { name }))
      } catch {
        setCommandToast(tChat('commandNickFailed'))
      }
      scheduleToastDismiss()
    },
    [scheduleToastDismiss, tChat, isDm, userId]
  )

  /* ── Empty states ── */
  if (!contextId) {
    if (isDm) {
      return <FriendsPage />
    }
    return (
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
        <header className="relative z-20 flex h-12 shrink-0 items-center gap-2 border-b border-black/20 px-2 shadow-sm md:px-4">
          {showNavButton && (
            <IconButton
              type="button"
              label={tA11y('openNavigationMenu')}
              onClick={useLayoutStore.getState().openNavDrawer}
              size="header"
            >
              <HamburgerIcon />
            </IconButton>
          )}
          <h1 className="text-base font-semibold text-gray-400">{tChat('selectChannel')}</h1>
        </header>
        <div className="flex min-h-0 flex-1" />
      </section>
    )
  }

  /* ── Scroll content ── */
  const emptyState =
    !isDm && !activeChannel ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
        <div className="rounded-full bg-surface-dark p-6 text-gray-400">
          <HashChannelIcon />
        </div>
        <p className="max-w-sm text-lg font-semibold text-white">{tChat('welcomeServerTitle')}</p>
        <p className="max-w-sm text-sm text-gray-400">
          {isMobile ? tChat('welcomeServerHintMobile') : tChat('welcomeServerHintDesktop')}
        </p>
      </div>
    ) : isLoading && messages.length === 0 ? (
      <DelayedRender loading delay={500} fallback={<div className="flex-1" />}>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12">
          <Spinner size="lg" />
          <p className="text-sm text-gray-400">{tChat('loadingMessages')}</p>
        </div>
      </DelayedRender>
    ) : messagesError && messages.length === 0 ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12">
        <p className="text-sm text-red-400">{messagesError}</p>
        <button
          type="button"
          onClick={() => store.requestLatest()}
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-text transition hover:bg-primary/80"
        >
          {tCommon('retry')}
        </button>
      </div>
    ) : !isDm && activeChannel && messages.length === 0 ? (
      <div className="flex flex-1 flex-col justify-end pb-6">
        <div className="border-t border-white/10 pt-4">
          <h2 className="text-2xl font-bold text-white">
            {tChat('channelBeginningLead')} <span className="text-primary">#{activeChannel.name}</span>
          </h2>
          <p className="mt-2 text-[15px] text-gray-400">{tChat('sparkConversation')}</p>
        </div>
      </div>
    ) : isDm && messages.length === 0 ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12">
        <svg
          className="h-10 w-10 text-gray-600"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
        <h3 className="text-sm font-medium text-gray-400">{tChat('noMessagesYet')}</h3>
        <p className="text-xs text-gray-500">{tChat('sayHello')}</p>
      </div>
    ) : null

  const messageList = (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      data-details-drawer-edge={edgeEnabled ? '' : undefined}
      {...(edgeEnabled ? detailsSwipe : { ref: dropZoneRef })}
    >
      {!isDm && pinned.pinnedOpen && channelId && (
        <PinnedPanel
          messages={pinned.pinnedMessages}
          loading={pinned.pinnedLoading}
          error={pinned.pinnedError}
          onRetry={() => void pinned.loadPinned()}
          onClose={() => pinned.setPinnedOpen(false)}
          canUnpin={isDm || isAdminOrOwner}
          channelId={channelId ?? undefined}
          conversationId={dmConversationId ?? undefined}
          onJump={scroll.handleJumpToMessage}
        />
      )}
      <MessageSurface
        scroll={scroll}
        messages={messages}
        isLoading={isLoading}
        hasMore={hasMore}
        hasNewer={hasNewer}
        mode={mode}
        contextId={contextId}
        emptyState={emptyState}
        lastOwnMsgId={lastOwnMsg?.id}
        seenByLabel={seenByLabel}
        onReply={handleReply}
        onUserClick={handleUserClick}
        onMentionClick={isDm ? undefined : handleMentionClick}
        channels={channelRefsRef.current}
        onChannelClick={dm.handleChannelClick}
        firstUnreadId={unreadSnapshot?.firstUnreadMessageId ?? null}
        unreadCount={unreadSnapshot?.unreadCount ?? 0}
        unreadSince={unreadSnapshot?.lastReadAt ?? null}
        onJumpToUnread={handleJumpToUnread}
        onMarkAsRead={catchupReader ? undefined : handleMarkAsRead}
      />

      <div aria-live="polite" aria-atomic="true" className="px-4 py-1 text-xs text-gray-400">
        {typingNames.length > 0 ? formatTyping(typingNames) : null}
      </div>

      {activeChannel?.isArchived ? (
        <div className="shrink-0 border-t border-black/20 bg-surface px-4 py-3">
          <div className="flex items-center gap-2 rounded-lg bg-surface-dark px-4 py-2.5 text-sm text-gray-400">
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <rect x="2" y="3" width="20" height="5" rx="1" />
              <path d="M4 8v11a2 2 0 002 2h12a2 2 0 002-2V8" />
              <line x1="10" y1="12" x2="14" y2="12" />
            </svg>
            This channel is archived. You can read messages but cannot send new ones.
          </div>
        </div>
      ) : isMuted && mutedUntil ? (
        <TimeoutBanner mutedUntil={mutedUntil} reason={mutedReason} mutedById={mutedById} />
      ) : !isDm && !canSend ? (
        <div className="shrink-0 border-t border-black/20 bg-surface px-4 py-3">
          <div className="flex items-center gap-2 rounded-lg bg-surface-dark px-4 py-2.5 text-sm text-gray-400">
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0110 0v4" />
            </svg>
            You do not have permission to send messages in this channel.
          </div>
        </div>
      ) : (
        <>
          {!isDm && showPollCreator && contextId && (
            <div className="px-4 pb-2">
              <PollCreator channelId={contextId} onClose={() => setShowPollCreator(false)} />
            </div>
          )}

          <UnifiedInput
            dropZoneRef={dropZoneRef}
            mode={mode}
            contextId={contextId}
            replyTarget={replyTarget}
            onCancelReply={() => setReplyTarget(null)}
            onSent={() => {
              if (hasNewer && navigator.onLine) {
                store.requestLatest()
              } else scroll.stickToBottom()
            }}
            channels={isDm ? dmMentionChannels(dm.mutualServers) : undefined}
            gifEnabled={gifEnabled}
            placeholder={
              isDm
                ? `Message ${dm.otherMember?.displayName ?? dm.otherMember?.username ?? ''}`
                : activeChannel
                  ? replyTarget
                    ? `Reply to ${replyTarget.authorName}...`
                    : `Message #${activeChannel.name}`
                  : 'Message'
            }
            onCommand={(cmd, args) => {
              if (!isDm && cmd === 'poll') {
                setShowPollCreator(true)
                return true
              }
              if (!isDm && cmd === 'nick') {
                handleNick(args)
                return true
              }
              return false
            }}
          />
        </>
      )}

      {cardUser && <ProfileCard user={cardUser} onClose={closeCard} anchorRect={cardRect} />}
      {commandToast && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 z-50 flex justify-center">
          <div className="pointer-events-auto rounded-lg bg-surface-darkest px-4 py-2 text-sm text-gray-200 shadow-lg ring-1 ring-white/10">
            {commandToast}
          </div>
        </div>
      )}
    </div>
  )

  const toggleDmTab = (tab: ConversationInfoTab) => {
    setDmSheetOpen(!dmSheetOpen || dmInfoTab !== tab)
    setDmInfoTab(tab)
    setSearchOpen(false)
  }

  const channelHeader = !isDm ? (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-2 border-b border-black/20 px-2 shadow-sm md:px-4">
      {activeChannel ? (
        <>
          {showNavButton ? (
            <IconButton
              type="button"
              label={tA11y('openNavigationMenu')}
              onClick={useLayoutStore.getState().openNavDrawer}
              size="header"
            >
              <HamburgerIcon />
            </IconButton>
          ) : (
            <HashChannelIcon />
          )}
          {isMobile ? (
            <button
              type="button"
              onClick={() => setChannelInfoOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={channelInfoOpen}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left"
            >
              <h1 className="truncate text-base font-semibold text-white">{activeChannel.name}</h1>
              <svg
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-gray-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path d="m9 5 7 7-7 7" />
              </svg>
            </button>
          ) : activeChannel.type === 'text' ? (
            <button
              type="button"
              onClick={() => {
                useThreadStore.getState().closeThread()
                setSearchOpen(false)
                useLayoutStore.getState().toggleChannelInfoDrawer()
              }}
              className="min-w-0 flex-1 text-left"
            >
              <h1 className="truncate text-base font-semibold text-white transition hover:text-gray-200">
                {activeChannel.name}
              </h1>
            </button>
          ) : (
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base font-semibold text-white">{activeChannel.name}</h1>
            </div>
          )}
          {!isMobile && (
            <div className="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={tChat('pinnedMessagesTitle')}
                size="header"
                className="relative"
                onClick={() => void pinned.handleOpenPinned()}
              >
                <PinnedListIcon />
                <CountBadge
                  count={activeChannel.pinnedCount ?? 0}
                  variant="primary"
                  className="absolute -right-0.5 -top-0.5"
                />
              </IconButton>
              <NotifBellMenu
                channelId={activeChannel.id}
                serverId={activeChannel.serverId}
              />
              {isAdminOrOwner && (
                <IconButton label={tChat('channelSettingsLabel')} size="header" onClick={() => setEditingChannel(true)}>
                  <SettingsCogIcon />
                </IconButton>
              )}
              <IconButton
                label={tChat('toggleMemberList')}
                size="header"
                onClick={() => {
                  if (panels.membersOverlay) useLayoutStore.getState().openMemberDrawer()
                  else useSettingsStore.getState().toggleMemberSidebarVisible()
                }}
              >
                <MembersIcon />
              </IconButton>
              <SearchBar
                searchOpen={searchOpen}
                query={searchQuery}
                onQueryChange={setSearchQuery}
                onSearch={(q) => {
                  useThreadStore.getState().closeThread()
                  setSearchQuery(q)
                  setSearchOpen(true)
                }}
                onClose={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
              />
            </div>
          )}
          {isMobile && (
            <IconButton
              size="header"
              label={tChat('channelInfoActionSearch')}
              onClick={() => {
                useThreadStore.getState().closeThread()
                setSearchOpen(true)
              }}
            >
              <SearchIcon />
            </IconButton>
          )}
        </>
      ) : (
        <h1 className="text-base font-semibold text-gray-400">{tChat('selectChannel')}</h1>
      )}
    </header>
  ) : null

  if (isDm) {
    return (
      <div ref={panels.ref} className="relative flex min-h-0 min-w-0 flex-1 bg-surface">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="relative z-20 flex h-12 shrink-0 items-center gap-2 border-b border-black/20 px-2 shadow-sm md:px-4">
            {showNavButton ? (
              <IconButton
                type="button"
                label={tA11y('openNavigationMenu')}
                onClick={useLayoutStore.getState().openNavDrawer}
                size="header"
              >
                <HamburgerIcon />
              </IconButton>
            ) : (
              <AtIcon />
            )}
            {isMobile ? (
              <button
                type="button"
                onClick={() => {
                  setDmInfoTab('details')
                  setDmSheetOpen(true)
                  setSearchOpen(false)
                }}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-1 text-left"
              >
                <h2 className="truncate text-[15px] font-semibold text-white">{dm.otherName}</h2>
                <svg
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-gray-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path d="m9 5 7 7-7 7" />
                </svg>
              </button>
            ) : (
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-white">{dm.otherName}</h2>
            )}
            {contextId && <DmCallButton conversationId={contextId} />}
            {viewingDmVoice && (
              <IconButton
                size="header"
                active={callChatOpen}
                label={tVoice(callChatOpen ? 'hideCallChat' : 'showCallChat')}
                aria-expanded={callChatOpen}
                aria-controls={callChatId}
                onClick={() => setCallChatOpen((open) => !open)}
              >
                <svg
                  aria-hidden="true"
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
                </svg>
              </IconButton>
            )}
            {isMobile && (
              <IconButton
                size="header"
                label={tChat('channelInfoActionSearch')}
                onClick={() => {
                  setDmSheetOpen(false)
                  setSearchOpen(true)
                }}
              >
                <SearchIcon />
              </IconButton>
            )}
            {!isMobile && (
              <>
                <IconButton
                  label={tChat('conversationInfo')}
                  size="header"
                  active={dmSheetOpen && dmInfoTab === 'details'}
                  aria-expanded={dmSheetOpen && dmInfoTab === 'details'}
                  onClick={() => toggleDmTab('details')}
                >
                  <MembersIcon />
                </IconButton>
                <IconButton
                  label={tChat('pinnedMessagesTitle')}
                  size="header"
                  active={dmSheetOpen && dmInfoTab === 'pins'}
                  aria-expanded={dmSheetOpen && dmInfoTab === 'pins'}
                  onClick={() => toggleDmTab('pins')}
                >
                  <PinnedListIcon />
                </IconButton>
                <div className="shrink-0">
                  <SearchBar
                    searchOpen={searchOpen}
                    query={searchQuery}
                    onQueryChange={setSearchQuery}
                    onSearch={(q) => {
                      setSearchQuery(q)
                      setSearchOpen(true)
                    }}
                    onClose={() => {
                      setSearchOpen(false)
                      setSearchQuery('')
                    }}
                  />
                </div>
              </>
            )}
          </header>
          {contextId && <DmCallInvitation conversationId={contextId} />}
          <DmCallLayout active={viewingDmVoice} chatOpen={callChatOpen} chatId={callChatId}>
            {messageList}
          </DmCallLayout>
        </div>
        {searchOpen ? (
          <ResponsivePanel
            overlay={panels.overlay}
            maxWidth={panels.maxPanelWidth}
            onClose={() => setSearchOpen(false)}
          >
            <Suspense fallback={null}>
              <SearchDrawer
                query={searchQuery}
                onQueryChange={setSearchQuery}
                onClose={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
                defaultScope="conversation"
                conversationId={dm.dmConvId ?? undefined}
              />
            </Suspense>
          </ResponsivePanel>
        ) : (dmSheetOpen || mobilePwa) && dm.currentConv ? (
          <ConversationInfoPanel
            key={contextId}
            drawerOpen={mobilePwa ? dmSheetOpen : undefined}
            overlay={panels.overlay}
            maxWidth={panels.maxPanelWidth}
            conversation={dm.currentConv}
            currentUserId={userId}
            otherMember={dm.otherMember}
            mutualServers={dm.mutualServers}
            tab={dmInfoTab}
            onTabChange={setDmInfoTab}
            pinned={pinned}
            onClose={() => setDmSheetOpen(false)}
            onSearch={() => setSearchOpen(true)}
            onJump={scroll.handleJumpToMessage}
          />
        ) : null}
      </div>
    )
  }

  return (
    <section ref={panels.ref} className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {channelHeader}
      {!isDm && activeChannel?.type === 'text' && <ChannelNote channel={activeChannel} />}

      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {messageList}
        </div>
        <ThreadPanel
          overlay={panels.overlay}
          maxWidth={panels.maxPanelWidth}
          gifEnabled={gifEnabled}
          onCommand={(cmd, args) => {
            if (!isDm && cmd === 'poll') {
              setShowPollCreator(true)
              return true
            }
            if (!isDm && cmd === 'nick') {
              handleNick(args)
              return true
            }
            return false
          }}
        />
        {searchOpen && (
          <ResponsivePanel
            overlay={panels.overlay}
            maxWidth={panels.maxPanelWidth}
            onClose={() => setSearchOpen(false)}
          >
            <Suspense fallback={null}>
              <SearchDrawer
                query={searchQuery}
                onQueryChange={setSearchQuery}
                onClose={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
              />
            </Suspense>
          </ResponsivePanel>
        )}
        {!threadOpen &&
          !searchOpen &&
          (!isMobile && channelInfoDrawerOpen && activeChannel && !isDm && activeChannel.type === 'text' ? (
            <ChannelInfoDrawer
              overlay={panels.overlay}
              maxWidth={panels.maxPanelWidth}
              onClose={() => useLayoutStore.getState().closeChannelInfoDrawer()}
              channelName={activeChannel.name}
              channelDescription={activeChannel.description}
              channelId={activeChannel.id}
              serverId={activeChannel.serverId}
            />
          ) : (
            !panels.membersOverlay &&
            memberSidebar && (
              <div className="relative h-full shrink-0" style={{ width: Math.min(memberWidth, panels.maxMemberWidth) }}>
                <PanelResizeHandle
                  label={tA11y('resizeMembers')}
                  value={Math.min(memberWidth, panels.maxMemberWidth)}
                  min={PANEL_LIMITS.members.min}
                  max={Math.min(PANEL_LIMITS.members.max, panels.maxMemberWidth)}
                  edge="left"
                  onChange={(width) => setPanelWidth('members', width)}
                  onReset={() => setPanelWidth('members', PANEL_LIMITS.members.default)}
                />
                {memberSidebar}
              </div>
            )
          ))}
      </div>

      {editingChannel && activeChannel && (
        <Suspense fallback={null}>
          <EditChannelModal channel={activeChannel} onClose={() => setEditingChannel(false)} />
        </Suspense>
      )}
      {isMobile && (mobilePwa || channelInfoOpen) && activeChannel && channelServer && (
        <ChannelInfoPanel
          key={activeChannel.id}
          open={channelInfoOpen}
          fullscreen={mobilePwa}
          onClose={() => setChannelInfoOpen(false)}
          channelName={activeChannel.name}
          channelDescription={activeChannel.description}
          channelType={activeChannel.type}
          channelId={activeChannel.id}
          serverId={activeChannel.serverId}
          serverName={channelServer.name}
          vanityCode={channelServer.vanityCode ?? null}
          pinnedCount={activeChannel.pinnedCount ?? 0}
          isAdmin={isAdminOrOwner}
          onSearch={() => {
            setChannelInfoOpen(false)
            setSearchOpen(true)
          }}
          onSettings={() => {
            setChannelInfoOpen(false)
            setEditingChannel(true)
          }}
          loadPinned={pinned.loadPinned}
          pinnedMessages={pinned.pinnedMessages}
          pinnedLoading={pinned.pinnedLoading}
          canUnpin={isAdminOrOwner}
          onJumpToMessage={(messageId) => {
            void scroll.handleJumpToMessage(messageId)
          }}
        />
      )}
    </section>
  )
}
