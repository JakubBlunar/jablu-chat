import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import SimpleBar from 'simplebar-react'
import { CloseIcon } from '@/components/ui/CloseIcon'
import { IconButton } from '@/components/ui/IconButton'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { useIsMobile } from '@/hooks/useMobile'
import { MobileSettingsShell } from '@/components/settings/MobileSettingsShell'
import { useAuthStore } from '@/stores/auth.store'
import type { Server } from '@/stores/server.store'
import { type Tab } from './server-settings/serverSettingsTypes'
import { BansTab } from './server-settings/tabs/BansTab'
import { OverviewTab } from './server-settings/tabs/OverviewTab'
import { RolesTab } from './server-settings/tabs/RolesTab'
import { MembersTab } from './server-settings/tabs/MembersTab'
import { WebhooksTab } from './server-settings/tabs/WebhooksTab'
import { BotsTab } from './server-settings/tabs/BotsTab'
import { EmojiStatsTab } from './server-settings/tabs/EmojiStatsTab'
import { AutoModTab } from './server-settings/tabs/AutoModTab'
import { AuditLogTab } from './server-settings/tabs/AuditLogTab'
import { InsightsTab } from './server-settings/tabs/InsightsTab'
import { OnboardingTab } from './server-settings/tabs/OnboardingTab'
import { DangerTab } from './server-settings/tabs/DangerTab'
import { WelcomeTab } from './server-settings/tabs/WelcomeTab'
import { AfkTab } from './server-settings/tabs/AfkTab'
import { LevelingTab } from './server-settings/tabs/LevelingTab'
import { SavedRepliesTab } from './server-settings/tabs/SavedRepliesTab'

const settingGroups = {
  general: ['overview', 'welcome', 'onboarding', 'afk', 'leveling', 'replies'],
  people: ['members', 'roles', 'bans', 'automod'],
  integrations: ['webhooks', 'bots', 'emoji-stats'],
  management: ['audit', 'insights', 'danger']
} satisfies Record<string, Tab[]>

export function ServerSettingsModal({ server, onClose }: { server: Server; onClose: () => void }) {
  const { t: tNav } = useTranslation('nav')
  const { t: tServerSettings } = useTranslation('server-settings')
  const { t: tCommon } = useTranslation('common')
  const [tab, setTab] = useState<Tab>('overview')
  const [visited, setVisited] = useState<Tab[]>(['overview'])
  const openTab = (next: Tab) => {
    setTab(next)
    setVisited((current) => (current.includes(next) ? current : [...current, next]))
  }
  const [filter, setFilter] = useState('')
  const isMobile = useIsMobile()
  const isOwner = useAuthStore((s) => s.user?.id) === server.ownerId
  const groups = (Object.entries(settingGroups) as [string, Tab[]][]).map(([name, tabs]) => [
    name,
    tabs.filter((key) => key !== 'danger' || isOwner)
  ] as const)
  const matchesFilter = (key: Tab) =>
    tServerSettings('tabs.' + key)
      .toLocaleLowerCase()
      .includes(filter.toLocaleLowerCase().trim())
  const currentLabel = tServerSettings(`tabs.${tab}`)

  const panes: { id: Tab; node: React.ReactNode }[] = [
    { id: 'overview', node: <OverviewTab server={server} /> },
    { id: 'welcome', node: <WelcomeTab server={server} /> },
    { id: 'afk', node: <AfkTab server={server} /> },
    { id: 'roles', node: <RolesTab server={server} /> },
    { id: 'members', node: <MembersTab server={server} /> },
    { id: 'bans', node: <BansTab server={server} /> },
    { id: 'webhooks', node: <WebhooksTab server={server} /> },
    { id: 'bots', node: <BotsTab server={server} /> },
    { id: 'emoji-stats', node: <EmojiStatsTab server={server} /> },
    { id: 'automod', node: <AutoModTab server={server} /> },
    { id: 'audit', node: <AuditLogTab server={server} /> },
    { id: 'insights', node: <InsightsTab server={server} /> },
    { id: 'onboarding', node: <OnboardingTab server={server} /> },
    { id: 'leveling', node: <LevelingTab server={server} /> },
    { id: 'replies', node: <SavedRepliesTab serverId={server.id} /> },
    { id: 'danger', node: <DangerTab server={server} onClose={onClose} /> }
  ]
  const tabContent = (
    <>
      {panes.map(
        (pane) =>
          visited.includes(pane.id) && (
            <div key={pane.id} hidden={tab !== pane.id}>
              {pane.node}
            </div>
          )
      )}
    </>
  )

  if (isMobile) {
    return (
      <MobileSettingsShell
        title={tNav('serverSettings')}
        detailTitle={currentLabel}
        tab={tab}
        closeLabel={tNav('closeServerSettings')}
        backLabel={tCommon('back')}
        onClose={onClose}
        className="fixed inset-0 z-50 flex flex-col bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        index={(openDetail) => (
          <div className="p-3">
            <input
              type="search"
              aria-label={tServerSettings('findSetting')}
              placeholder={tServerSettings('findSetting')}
              className="mb-3 w-full rounded bg-surface-darkest p-3"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {groups.map(([name, tabs]) => {
              const visible = tabs.filter(matchesFilter)
              if (!visible.length) return null
              return (
                <section key={name}>
                  <h2 className="mt-3 px-3 text-xs font-semibold text-gray-400">
                    {tServerSettings('indexGroups.' + name)}
                  </h2>
                  {visible.map((key) => (
                    <button
                      type="button"
                      key={key}
                      data-settings-key={key}
                      className="block min-h-11 w-full rounded px-3 text-left hover:bg-white/10"
                      onClick={() => {
                        openTab(key)
                        openDetail()
                      }}
                    >
                      {tServerSettings('tabs.' + key)}
                    </button>
                  ))}
                </section>
              )
            })}
            {!groups.some(([, tabs]) => tabs.some(matchesFilter)) && (
              <p role="status" className="p-3 text-sm text-gray-400">
                {tServerSettings('lists.noResults')}
              </p>
            )}
          </div>
        )}
      >
        <div className="p-4">{tabContent}</div>
      </MobileSettingsShell>
    )
  }

  return (
    <ModalOverlay
      onClose={onClose}
      maxWidth="max-w-[960px]"
      noPadding
      aria-label={tNav('serverSettings')}
      dialogBodyScroll={false}
      className="flex h-[80vh] min-h-0"
    >
      <SimpleBar className="w-56 shrink-0 bg-surface-darkest p-3">
        <h2 className="mb-3 px-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
          {tNav('serverSettings')}
        </h2>
        <nav className="flex flex-col gap-3" aria-label={tNav('serverSettings')}>
          {groups.map(([name, tabs]) => (
            <section key={name}>
              <h3 className="mb-1 px-2 text-xs font-semibold text-gray-400">
                {tServerSettings('indexGroups.' + name)}
              </h3>
              <div className="flex flex-col gap-0.5">
                {tabs.map((tabKey) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => openTab(tabKey)}
                    aria-current={tab === tabKey ? 'page' : undefined}
                    className={`rounded-md px-2 py-1.5 text-left text-sm transition ${
                      tab === tabKey
                        ? 'bg-surface-selected text-white'
                        : 'text-gray-300 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    {tServerSettings(`tabs.${tabKey}`)}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </nav>
      </SimpleBar>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-6 py-4">
          <h1 className="text-lg font-semibold text-white">{currentLabel}</h1>
          <IconButton size="header" label={tCommon('close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </div>

        <SimpleBar className="min-h-0 flex-1 p-6">{tabContent}</SimpleBar>
      </div>
    </ModalOverlay>
  )
}
