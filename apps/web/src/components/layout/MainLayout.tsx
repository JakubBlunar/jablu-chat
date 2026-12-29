import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { useTranslation } from 'react-i18next'
import { SkipToMainLink } from '@/components/a11y/SkipToMainLink'
import { INITIAL_CONNECTION_BANNER_DELAY_MS, shouldShowConnectionLost } from '@/components/layout/connectionBanner'
import { ChannelSidebar } from '@/components/channel/ChannelSidebar'
import { ServerDialogsProvider } from '@/components/server/ServerDialogsProvider'
import { Spinner } from '@/components/ui'
import { DmSidebar } from '@/components/dm/DmSidebar'
import { DmCallNotifications } from '@/components/dm/DmCallNotifications'
import { MemberDrawer } from '@/components/member/MemberDrawer'
import { MemberSidebar } from '@/components/member/MemberSidebar'
import { MessageArea } from '@/components/chat/MessageArea'
import { ForumView } from '@/components/forum/ForumView'
import { MobileNavDrawer } from '@/components/layout/MobileNavDrawer'
import { MobileBottomNav } from '@/components/layout/MobileBottomNav'
import { MobileViewport } from '@/components/layout/MobileViewport'
import { ServerSidebar } from '@/components/server/ServerSidebar'
import { UserFooter } from '@/components/layout/UserFooter'
import { ToastContainer } from '@/components/ToastContainer'
const VoiceAudioManager = lazy(() =>
  import('@/components/voice/VoiceAudioManager').then((m) => ({ default: m.VoiceAudioManager }))
)
import { useAppBadge } from '@/hooks/useAppBadge'
import { useActivityReporter } from '@/hooks/useActivityReporter'
import { usePresenceReporter } from '@/hooks/usePresenceReporter'
import { useDetectedActivity } from '@/hooks/useDetectedActivity'
import { useIsMobile, useIsTablet } from '@/hooks/useMobile'
import { useChannelSocketSync } from '@/hooks/useChannelSocketSync'
import { useCacheBootstrap } from '@/hooks/useCacheBootstrap'
import { useRouteSync } from '@/hooks/useRouteSync'
import { useServerResources } from '@/hooks/useServerResources'
import { useSocket } from '@/hooks/useSocket'
import { useChannelStore } from '@/stores/channel.store'
import { useLayoutStore } from '@/stores/layout.store'
import { useSettingsStore } from '@/stores/settings.store'
import { useDmStore } from '@/stores/dm.store'
import { useNavHistoryStore } from '@/stores/navHistory.store'
import { useServerStore } from '@/stores/server.store'
import { useAuthStore } from '@/stores/auth.store'
import { useBookmarkStore } from '@/stores/bookmark.store'
import { useGifStore } from '@/stores/gif.store'
import { useActivityStore } from '@/stores/activity.store'
import { PwaInstallBanner } from '@/components/PwaInstallBanner'
import { NavigationErrorBanner } from '@/components/NavigationErrorBanner'
import { UpdateBanner } from '@/components/UpdateBanner'
import { CommandPalette } from '@/components/CommandPalette'
import { CommandPaletteButton } from '@/components/CommandPaletteButton'
import { useVoiceConnectionStore } from '@/stores/voice-connection.store'
import { OnboardingWizard } from '@/components/server/OnboardingWizard'
import { SearchReturnBar } from '@/components/search/SearchReturnBar'
import { InboxReadingBar } from '@/components/notifications/InboxReadingBar'

const SettingsModal = lazy(() =>
  import('@/components/settings/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
const VoiceRoom = lazy(() => import('@/components/voice/VoiceRoom').then((m) => ({ default: m.VoiceRoom })))
const ScreenSharePicker = lazy(() =>
  import('@/components/voice/ScreenSharePicker').then((m) => ({ default: m.ScreenSharePicker }))
)

function ConnectedVoiceTools() {
  const connected = useVoiceConnectionStore((s) => s.room !== null)
  return connected ? (
    <>
      <Suspense fallback={null}><VoiceAudioManager /></Suspense>
      <Suspense fallback={null}><ScreenSharePicker /></Suspense>
    </>
  ) : null
}

function ConnectionBanner({ isConnected }: { isConnected: boolean }) {
  const { t } = useTranslation('a11y')
  const [showReconnected, setShowReconnected] = useState(false)
  const [initialWaitElapsed, setInitialWaitElapsed] = useState(false)
  const hasConnected = useRef(false)
  const wasDisconnected = useRef(false)

  useEffect(() => {
    if (isConnected) {
      setInitialWaitElapsed(false)
      return
    }
    const timer = setTimeout(() => setInitialWaitElapsed(true), INITIAL_CONNECTION_BANNER_DELAY_MS)
    return () => clearTimeout(timer)
  }, [isConnected])

  useEffect(() => {
    if (!isConnected) {
      if (hasConnected.current) {
        wasDisconnected.current = true
      }
      setShowReconnected(false)
    } else {
      hasConnected.current = true
      if (wasDisconnected.current) {
        wasDisconnected.current = false
        setShowReconnected(true)
        const t = setTimeout(() => setShowReconnected(false), 3000)
        return () => clearTimeout(t)
      }
    }
  }, [isConnected])

  if (shouldShowConnectionLost({
    isConnected,
    hasConnected: hasConnected.current,
    initialWaitElapsed
  })) {
    return (
      <div
        className="shrink-0 bg-amber-600 px-4 py-1.5 text-center text-xs font-medium text-white"
        role="status"
        aria-live="polite"
      >
        {t('connectionLost')}
      </div>
    )
  }

  if (showReconnected) {
    return (
      <div
        className="shrink-0 bg-emerald-600 px-4 py-1.5 text-center text-xs font-medium text-on-solid"
        role="status"
        aria-live="polite"
      >
        {t('reconnected')}
      </div>
    )
  }

  return null
}

function HamburgerIcon() {
  return (
    <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  )
}

export function MainLayout() {
  return (
    <ServerDialogsProvider>
      <Outlet />
      <MainLayoutContent />
    </ServerDialogsProvider>
  )
}

function MainLayoutContent() {
  const { t } = useTranslation('a11y')
  const { t: tCommon } = useTranslation('common')
  // Offline routes read through the session binding established by bootstrap.
  useCacheBootstrap(useAuthStore((s) => s.user?.id ?? null))
  useRouteSync()
  useServerResources()

  const { socket, isConnected } = useSocket()
  useChannelSocketSync(isConnected)
  const isMobile = useIsMobile()
  const isTablet = useIsTablet()

  const openNavDrawer = useLayoutStore((s) => s.openNavDrawer)
  const channelInfoDrawerOpen = useLayoutStore((s) => s.channelInfoDrawerOpen)
  const memberSidebarVisible = useSettingsStore((s) => s.memberSidebarVisible)

  useActivityReporter(socket)
  usePresenceReporter(socket)
  useDetectedActivity(socket)
  useAppBadge()

  const { viewMode, fetchServers, servers, serversLoading } = useServerStore(
    useShallow((s) => ({
      viewMode: s.viewMode,
      fetchServers: s.fetchServers,
      servers: s.servers,
      serversLoading: s.isLoading
    }))
  )
  const { channels, currentChannelId } = useChannelStore(
    useShallow((s) => ({
      channels: s.channels,
      currentChannelId: s.currentChannelId
    }))
  )
  const currentChannelType = channels.find((c) => c.id === currentChannelId)?.type

  const viewingVoiceRoom = useVoiceConnectionStore((s) => s.viewingVoiceRoom)
  const currentConvId = useDmStore((s) => s.currentConversationId)

  const [settings, setSettings] = useState<{ tab?: string; returnToCaller?: boolean } | null>(null)
  const openSettings = useCallback((tab?: string) => setSettings({ tab }), [])
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string | { tab: string; returnToCaller?: boolean }>).detail
      setSettings(typeof detail === 'string' ? { tab: detail } : detail ?? {})
    }
    window.addEventListener('open-settings', handler)
    return () => window.removeEventListener('open-settings', handler)
  }, [])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '/' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        openSettings('shortcuts')
      }
      if (e.key === 'k' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setCommandPaletteOpen((prev) => !prev)
      }
      // Shift+? anywhere (outside inputs) opens the shortcut cheat-sheet.
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = e.target as HTMLElement | null
        const isEditable =
          target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
        if (!isEditable) {
          e.preventDefault()
          openSettings('shortcuts')
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isMobile, openSettings])

  useEffect(() => {
    // Covers signing in as a different user without a page reload; the
    // landing route does the same check for the reload case.
    useNavHistoryStore.getState().syncUser(useAuthStore.getState().user?.id ?? null)
    void fetchServers()
    if (!useBookmarkStore.getState().loaded) useBookmarkStore.getState().fetchIds()
    void useActivityStore
      .getState()
      .fetchServerPrefs()
      .catch(() => {})
  }, [fetchServers])

  useEffect(() => {
    void useGifStore.getState().fetch()
  }, [])

  const showMemberSidebar = !isMobile && memberSidebarVisible && !channelInfoDrawerOpen

  // ─── Mobile layout ───
  if (isMobile) {
    return (
      <MobileViewport>
        <SkipToMainLink />
        <ConnectedVoiceTools />
        <DmCallNotifications />
        <ToastContainer />
        <ConnectionBanner isConnected={isConnected} />
        <PwaInstallBanner />
        <NavigationErrorBanner />
        <UpdateBanner />
        <div id="main-content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <InboxReadingBar />
          <SearchReturnBar />
          {viewMode === 'dm' ? (
            <MessageArea mode="dm" contextId={currentConvId} />
          ) : serversLoading && servers.length === 0 ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="flex h-12 shrink-0 items-center gap-1 border-b border-black/20 bg-surface px-2 shadow-sm">
                <button
                  type="button"
                  aria-label={t('openNavigationMenu')}
                  onClick={openNavDrawer}
                  className="flex h-10 w-10 items-center justify-center rounded-md text-gray-400 transition hover:bg-white/10 hover:text-white"
                >
                  <HamburgerIcon />
                </button>
              </header>
              <div className="flex flex-1 flex-col items-center justify-center gap-3">
                <Spinner size="xl" />
                <p className="text-sm text-gray-400">{tCommon('loadingServers')}</p>
              </div>
            </div>
          ) : servers.length === 0 ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="flex h-12 shrink-0 items-center gap-1 border-b border-black/20 bg-surface px-2 shadow-sm">
                <button
                  type="button"
                  aria-label={t('openNavigationMenu')}
                  onClick={openNavDrawer}
                  className="flex h-10 w-10 items-center justify-center rounded-md text-gray-400 transition hover:bg-white/10 hover:text-white"
                >
                  <HamburgerIcon />
                </button>
              </header>
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <p className="text-lg font-semibold text-white">{tCommon('noServersTitle')}</p>
                <p className="max-w-md text-sm text-gray-400">{tCommon('noServersHintMobile')}</p>
              </div>
            </div>
          ) : viewingVoiceRoom || currentChannelType === 'voice' ? (
            <Suspense fallback={<Spinner size="lg" className="flex-1" />}>
              <VoiceRoom />
            </Suspense>
          ) : currentChannelType === 'forum' && currentChannelId ? (
            <ForumView channelId={currentChannelId} onOpenNav={openNavDrawer} />
          ) : (
            <MessageArea mode="channel" contextId={currentChannelId} />
          )}
        </div>
        <MobileBottomNav onOpenSettings={() => openSettings()} />
        <MobileNavDrawer onOpenSettings={openSettings} onOpenQuickSwitcher={() => setCommandPaletteOpen(true)} />
        <MemberDrawer />
        <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} />
        {settings && (
          <Suspense fallback={<Spinner size="lg" className="fixed inset-0 z-50 bg-black/60" />}>
            <SettingsModal
              open
              initialTab={settings.tab}
              returnToCaller={settings.returnToCaller}
              onClose={() => setSettings(null)}
            />
          </Suspense>
        )}
      </MobileViewport>
    )
  }

  // ─── DM layout (desktop/tablet) ───
  if (viewMode === 'dm') {
    return (
      <div className="flex h-full flex-col overflow-clip bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white">
        <SkipToMainLink />
        <ConnectedVoiceTools />
        <DmCallNotifications />
        <ToastContainer />
        <ConnectionBanner isConnected={isConnected} />
        <PwaInstallBanner />
        <NavigationErrorBanner />
        <UpdateBanner />
        <div className="flex min-h-0 flex-1">
          {/* Left region: server rail + DM sidebar stacked above a shared,
              full-width user panel (Discord-style) spanning both columns. */}
          <div className={`${isTablet ? 'hidden' : 'flex'} min-h-0 shrink-0 flex-col`}>
            <div className="flex min-h-0 flex-1">
              <ServerSidebar />
              <DmSidebar />
            </div>
            <CommandPaletteButton onOpen={() => setCommandPaletteOpen(true)} />
            <UserFooter onOpenSettings={openSettings} className="px-2 py-2.5" />
          </div>
          <div id="main-content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
            <InboxReadingBar />
            <MessageArea mode="dm" contextId={currentConvId} compactNavigation={isTablet} />
          </div>
        </div>
        {isTablet && (
          <MobileNavDrawer onOpenSettings={openSettings} onOpenQuickSwitcher={() => setCommandPaletteOpen(true)} />
        )}
        <MemberDrawer />
        <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} />
        {settings && (
          <Suspense fallback={<Spinner size="lg" className="fixed inset-0 z-50 bg-black/60" />}>
            <SettingsModal
              open
              initialTab={settings.tab}
              returnToCaller={settings.returnToCaller}
              onClose={() => setSettings(null)}
            />
          </Suspense>
        )}
      </div>
    )
  }

  // ─── Server layout (desktop/tablet) ───
  return (
    <div className="flex h-full flex-col overflow-clip bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-white">
      <SkipToMainLink />
      <ConnectedVoiceTools />
      <DmCallNotifications />
      <ToastContainer />
      <ConnectionBanner isConnected={isConnected} />
      <PwaInstallBanner />
      <NavigationErrorBanner />
      <UpdateBanner />
      <div className="flex min-h-0 flex-1">
        {/* Left region: server rail + channel sidebar stacked above a shared,
            full-width user panel (Discord-style) spanning both columns. */}
        <div className={`${isTablet ? 'hidden' : 'flex'} min-h-0 shrink-0 flex-col`}>
          <div className="flex min-h-0 flex-1">
            <ServerSidebar />
            <ChannelSidebar />
          </div>
          <CommandPaletteButton onOpen={() => setCommandPaletteOpen(true)} />
          <UserFooter onOpenSettings={openSettings} className="px-2 py-2.5" />
        </div>
        <div id="main-content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <InboxReadingBar />
          {isTablet && servers.length === 0 && (
            <header className="flex h-12 shrink-0 items-center border-b border-white/10 px-2">
              <button
                type="button"
                aria-label={t('openNavigationMenu')}
                onClick={openNavDrawer}
                className="flex h-11 w-11 items-center justify-center rounded text-gray-400 hover:bg-white/10"
              >
                <HamburgerIcon />
              </button>
            </header>
          )}
          {serversLoading && servers.length === 0 ? (
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3">
              <Spinner size="xl" />
              <p className="text-sm text-gray-400">{tCommon('loadingServers')}</p>
            </div>
          ) : servers.length === 0 ? (
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-lg font-semibold text-white">{tCommon('noServersTitle')}</p>
              <p className="max-w-md text-sm text-gray-400">{tCommon('noServersHintDesktop')}</p>
            </div>
          ) : viewingVoiceRoom || currentChannelType === 'voice' ? (
            <Suspense fallback={<Spinner size="lg" className="flex-1" />}>
              <VoiceRoom />
            </Suspense>
          ) : currentChannelType === 'forum' && currentChannelId ? (
            <ForumView channelId={currentChannelId} onOpenNav={isTablet ? openNavDrawer : undefined} />
          ) : (
            <MessageArea
              mode="channel"
              compactNavigation={isTablet}
              contextId={currentChannelId}
              memberSidebar={showMemberSidebar ? <MemberSidebar /> : null}
            />
          )}
        </div>
      </div>
      {isTablet && (
        <MobileNavDrawer onOpenSettings={openSettings} onOpenQuickSwitcher={() => setCommandPaletteOpen(true)} />
      )}
      <MemberDrawer />
      <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} />
      {settings && (
        <Suspense fallback={<Spinner size="lg" className="fixed inset-0 z-50 bg-black/60" />}>
          <SettingsModal
            open
            initialTab={settings.tab}
            returnToCaller={settings.returnToCaller}
            onClose={() => setSettings(null)}
          />
        </Suspense>
      )}
      {viewMode === 'server' && <OnboardingWizard />}
    </div>
  )
}
