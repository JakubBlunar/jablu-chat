import { hasPermission, Permission, permsToBigInt, type Channel, type ChannelCategory, type Message } from '@chat/shared'
import { api } from '@/lib/api'
import { toChronological } from '@/lib/message-pagination'
import { useAuthStore } from '@/stores/auth.store'
import { useMessageStore } from '@/stores/message.store'
import { useNavHistoryStore } from '@/stores/navHistory.store'
import { useServerStore } from '@/stores/server.store'
import { channelKey, peekContext, putContext } from './messageCache'
import { forgetServerHistory, getChannels, getPermissions, putChannels, putPermissions } from './structureCache'

type MessagesPage = { messages: Message[]; hasMore: boolean }

const warming = new Map<string, Promise<void>>()

function lostAccess(error: unknown): boolean {
  const status = (error as { status?: number })?.status
  return status === 401 || status === 403 || status === 404
}

function landingChannel(serverId: string, channels: Channel[]): Channel | undefined {
  const remembered = useNavHistoryStore.getState().getLastChannel(serverId)
  return (
    channels.find((channel) => channel.id === remembered && (channel.type === 'text' || channel.type === 'forum')) ??
    channels
      .filter((channel) => channel.type === 'text' && !channel.isArchived)
      .sort((a, b) => a.position - b.position)[0]
  )
}

/**
 * Refresh one sidebar, then the landing channel's newest page when it is not
 * already cached. Writes only to the cache, so a hover or a late response
 * cannot replace the conversation on screen.
 */
export function warmServer(serverId: string): Promise<void> {
  const existing = warming.get(serverId)
  if (existing) return existing
  const started = Date.now()
  const owner = useAuthStore.getState().user?.id ?? null
  const task = refreshServer(serverId, started, owner).finally(() => {
    if (warming.get(serverId) === task) warming.delete(serverId)
  })
  warming.set(serverId, task)
  return task
}

async function refreshServer(serverId: string, started: number, owner: string | null): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  try {
    const [channels, categories, permissions] = await Promise.all([
      api.get<Channel[]>(`/api/servers/${serverId}/channels`),
      api.get<ChannelCategory[]>(`/api/servers/${serverId}/categories`),
      api.getAllChannelPermissions(serverId)
    ])
    if (useAuthStore.getState().user?.id !== owner) return
    const currentChannels = getChannels(serverId)
    if (!currentChannels || currentChannels.updatedAt <= started) putChannels(serverId, channels, categories)
    const currentPermissions = getPermissions(serverId)
    if (!currentPermissions || currentPermissions.updatedAt <= started) putPermissions(serverId, permissions)
    await warmLandingMessages(serverId, channels, permissions, started, owner)
  } catch (error) {
    if (lostAccess(error)) forgetServerHistory(serverId)
  }
}

async function warmLandingMessages(
  serverId: string,
  channels: Channel[],
  permissions: Record<string, string>,
  started: number,
  owner: string | null
): Promise<void> {
  const landing = landingChannel(serverId, channels)
  if (!landing || landing.type !== 'text') return
  const granted = permissions[landing.id]
  if (granted === undefined || !hasPermission(permsToBigInt(granted), Permission.VIEW_CHANNEL)) return
  const key = channelKey(landing.id)
  if (peekContext(key)) return
  const page = await api.get<MessagesPage>(`/api/channels/${landing.id}/messages?limit=50`)
  if (useAuthStore.getState().user?.id !== owner) return
  if (useMessageStore.getState().loadedForChannelId === landing.id) return
  const cached = peekContext(key)
  if (cached && cached.updatedAt > started) return
  putContext(key, {
    messages: toChronological(page.messages),
    hasMore: page.hasMore,
    hasNewer: false
  })
}

/** After the open conversation is settled, refresh the other sidebars. */
export function warmOtherServers(): void {
  const run = () => {
    const current = useServerStore.getState().currentServerId
    for (const server of useServerStore.getState().servers) {
      if (server.id !== current) void warmServer(server.id)
    }
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 })
  else setTimeout(run, 0)
}
