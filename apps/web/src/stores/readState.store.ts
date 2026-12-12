import { create } from 'zustand'
import type { ReadBoundary } from '@chat/shared'
import { api } from '@/lib/api'
import { computeChannelBadge, type NotifLevel } from '@/lib/unread'

type ChannelUnread = {
  unreadCount: number
  mentionCount: number
  lastReadAt: string
  firstUnreadMessageId: string | null
}

/**
 * Keeps the first-unread marker stable while reading history. Cleared when
 * the reader reaches the latest messages, leaves, or explicitly marks read.
 */
export type ChannelViewSnapshot = {
  unreadCount: number
  firstUnreadMessageId: string | null
  lastReadAt: string
}

type ReadStateState = {
  channels: Map<string, ChannelUnread>
  dms: Map<string, ChannelUnread>
  channelToServer: Map<string, string>
  channelViewSnapshots: Map<string, ChannelViewSnapshot>
  dmViewSnapshots: Map<string, ChannelViewSnapshot>
  fetchAll: () => Promise<void>
  reset: () => void
  ackServer: (serverId: string) => Promise<boolean>
  ackChannel: (channelId: string, boundary?: ReadBoundary) => Promise<boolean>
  ackDm: (conversationId: string, boundary?: ReadBoundary) => Promise<boolean>
  removeDm: (conversationId: string) => void
  markDmUnread: (conversationId: string) => Promise<boolean>
  pausedDmAcks: Set<string>
  resumeDmAck: (conversationId: string) => void
  incrementChannel: (channelId: string, isMention: boolean, serverId?: string, messageId?: string, thread?: boolean) => void
  incrementDm: (conversationId: string, messageId?: string) => void
  captureChannelView: (channelId: string) => void
  captureDmView: (conversationId: string) => void
  clearChannelView: (channelId: string) => void
  clearDmView: (conversationId: string) => void
  getServerUnread: (
    serverId: string,
    getEffective: (channelId: string, serverId?: string) => NotifLevel
  ) => { unread: boolean; mentions: number }
}

const pendingDmAcks = new Map<string, Promise<boolean>>()
let readRequest = 0

export const useReadStateStore = create<ReadStateState>()((set, get) => ({
  channels: new Map(),
  dms: new Map(),
  channelToServer: new Map(),
  channelViewSnapshots: new Map(),
  dmViewSnapshots: new Map(),
  pausedDmAcks: new Set(),
  resumeDmAck: (conversationId) => {
    const pausedDmAcks = new Set(get().pausedDmAcks)
    pausedDmAcks.delete(conversationId)
    set({ pausedDmAcks })
  },

  fetchAll: async () => {
    const request = ++readRequest
    try {
      const data = await api.getReadStates()
      if (request !== readRequest) return
      const channels = new Map<string, ChannelUnread>()
      const dms = new Map<string, ChannelUnread>()
      const channelToServer = new Map<string, string>()
      for (const rs of data.channels) {
        channels.set(rs.channelId, {
          unreadCount: rs.unreadCount ?? 0,
          mentionCount: rs.mentionCount,
          lastReadAt: rs.lastReadAt,
          firstUnreadMessageId: rs.firstUnreadMessageId ?? null
        })
        if (rs.serverId) {
          channelToServer.set(rs.channelId, rs.serverId)
        }
      }
      for (const rs of data.dms) {
        dms.set(rs.conversationId, {
          unreadCount: rs.unreadCount ?? 0,
          mentionCount: rs.mentionCount,
          lastReadAt: rs.lastReadAt,
          firstUnreadMessageId: rs.firstUnreadMessageId ?? null
        })
      }
      const channelViewSnapshots = new Map(get().channelViewSnapshots)
      const dmViewSnapshots = new Map(get().dmViewSnapshots)
      for (const id of channelViewSnapshots.keys()) {
        if (channels.get(id)?.unreadCount === 0) channelViewSnapshots.delete(id)
      }
      for (const id of dmViewSnapshots.keys()) {
        if (dms.get(id)?.unreadCount === 0) dmViewSnapshots.delete(id)
      }
      set({ channels, dms, channelToServer, channelViewSnapshots, dmViewSnapshots })
    } catch (error) {
      console.error('Failed to refresh unread state', error)
    }
  },

  reset: () => {
    readRequest++
    set({ channels: new Map(), dms: new Map(), channelToServer: new Map(),
      channelViewSnapshots: new Map(), dmViewSnapshots: new Map(), pausedDmAcks: new Set() })
  },

  ackServer: async (serverId) => {
    const previous = get().channels
    try {
      await api.ackServer(serverId)
    } catch (error) {
      console.error('Failed to mark server as read', error)
      return false
    }
    const { channels, channelToServer } = get()
    const updated = new Map(channels)
    const channelViewSnapshots = new Map(get().channelViewSnapshots)
    for (const [chId, sid] of channelToServer) {
      if (sid !== serverId || channels.get(chId) !== previous.get(chId)) continue
      updated.set(chId, {
        unreadCount: 0,
        mentionCount: 0,
        lastReadAt: new Date().toISOString(),
        firstUnreadMessageId: null
      })
      channelViewSnapshots.delete(chId)
    }
    set({ channels: updated, channelViewSnapshots })
    return true
  },

  ackChannel: async (channelId, boundary) => {
    const previous = get().channels.get(channelId)
    const requestAtStart = readRequest
    try {
      if (boundary) await api.ackChannel(channelId, boundary)
      else await api.ackChannel(channelId)
    } catch (error) {
      console.error('Failed to mark channel as read', error)
      return false
    }
    // A refresh that started during the acknowledgement owns the document.
    if (boundary && readRequest !== requestAtStart) return true
    if (get().channels.get(channelId) !== previous) return false
    if (previous?.unreadCount === 0 && previous.mentionCount === 0) {
      if (get().channelViewSnapshots.has(channelId)) get().clearChannelView(channelId)
      return true
    }
    const channels = new Map(get().channels)
    channels.set(channelId, {
      unreadCount: 0,
      mentionCount: 0,
      lastReadAt: new Date().toISOString(),
      firstUnreadMessageId: null
    })
    const channelViewSnapshots = new Map(get().channelViewSnapshots)
    channelViewSnapshots.delete(channelId)
    set({ channels, channelViewSnapshots })
    return true
  },

  removeDm: (conversationId) => {
    // A response captured before closing the chat must not restore its badge.
    ++readRequest
    const dms = new Map(get().dms)
    const dmViewSnapshots = new Map(get().dmViewSnapshots)
    const pausedDmAcks = new Set(get().pausedDmAcks)
    dms.delete(conversationId)
    dmViewSnapshots.delete(conversationId)
    pausedDmAcks.delete(conversationId)
    set({ dms, dmViewSnapshots, pausedDmAcks })
  },

  ackDm: (conversationId, boundary) => {
    const pending = pendingDmAcks.get(conversationId)
    if (pending) {
      return boundary ? pending.then(() => get().pausedDmAcks.has(conversationId) ? false : get().ackDm(conversationId, boundary)) : pending
    }
    const operation = (async () => {
    const previous = get().dms.get(conversationId)
    const requestAtStart = readRequest
    try {
      if (boundary) await api.ackDm(conversationId, boundary)
      else await api.ackDm(conversationId)
    } catch (error) {
      console.error('Failed to mark DM as read', error)
      return false
    }
    if (boundary && readRequest !== requestAtStart) return true
    if (get().dms.get(conversationId) !== previous) return false
    if (previous?.unreadCount === 0 && previous.mentionCount === 0) {
      if (get().dmViewSnapshots.has(conversationId)) get().clearDmView(conversationId)
      return true
    }
    const dms = new Map(get().dms)
    dms.set(conversationId, {
      unreadCount: 0,
      mentionCount: 0,
      lastReadAt: new Date().toISOString(),
      firstUnreadMessageId: null
    })
    const dmViewSnapshots = new Map(get().dmViewSnapshots)
    dmViewSnapshots.delete(conversationId)
    set({ dms, dmViewSnapshots })
    return true
    })()
    pendingDmAcks.set(conversationId, operation)
    void operation.finally(() => {
      if (pendingDmAcks.get(conversationId) === operation) pendingDmAcks.delete(conversationId)
    })
    return operation
  },

  markDmUnread: async (conversationId) => {
    set({ pausedDmAcks: new Set([...get().pausedDmAcks, conversationId]) })
    await pendingDmAcks.get(conversationId)
    try {
      await api.markDmUnread(conversationId)
      const dms = new Map(get().dms)
      const previous = dms.get(conversationId)
      dms.set(conversationId, {
        lastReadAt: previous?.lastReadAt ?? new Date(0).toISOString(),
        unreadCount: Math.max(previous?.unreadCount ?? 0, 1),
        mentionCount: previous?.mentionCount ?? 0,
        firstUnreadMessageId: previous?.firstUnreadMessageId ?? null
      })
      set({ dms })
      return true
    } catch (error) {
      console.error('Failed to mark DM as unread', error)
      get().resumeDmAck(conversationId)
      return false
    }
  },

  incrementChannel: (channelId, isMention, serverId, messageId, thread = false) => {
    const channels = new Map(get().channels)
    const current = channels.get(channelId) ?? {
      unreadCount: 0,
      mentionCount: 0,
      lastReadAt: new Date(0).toISOString(),
      firstUnreadMessageId: null
    }
    channels.set(channelId, {
      ...current,
      unreadCount: current.unreadCount + (thread ? 0 : 1),
      mentionCount: isMention ? current.mentionCount + 1 : current.mentionCount,
      // Capture the oldest unread message id so the "New Messages" divider
      // works on the user's next visit. Only set on the 0 -> 1 transition.
      firstUnreadMessageId: current.firstUnreadMessageId ?? (thread ? null : messageId ?? null)
    })
    const update: Partial<ReadStateState> = { channels }
    if (serverId && !get().channelToServer.has(channelId)) {
      const channelToServer = new Map(get().channelToServer)
      channelToServer.set(channelId, serverId)
      update.channelToServer = channelToServer
    }
    set(update)
  },

  incrementDm: (conversationId, messageId?) => {
    const dms = new Map(get().dms)
    const current = dms.get(conversationId) ?? {
      unreadCount: 0,
      mentionCount: 0,
      lastReadAt: new Date(0).toISOString(),
      firstUnreadMessageId: null
    }
    dms.set(conversationId, {
      ...current,
      unreadCount: current.unreadCount + 1,
      mentionCount: current.mentionCount + 1,
      firstUnreadMessageId: current.firstUnreadMessageId ?? messageId ?? null
    })
    set({ dms })
  },

  captureChannelView: (channelId) => {
    const { channels, channelViewSnapshots } = get()
    if (channelViewSnapshots.has(channelId)) return
    const live = channels.get(channelId)
    if (!live || live.unreadCount === 0 || !live.firstUnreadMessageId) return
    const next = new Map(channelViewSnapshots)
    next.set(channelId, {
      unreadCount: live.unreadCount,
      firstUnreadMessageId: live.firstUnreadMessageId,
      lastReadAt: live.lastReadAt
    })
    set({ channelViewSnapshots: next })
  },

  captureDmView: (conversationId) => {
    const { dms, dmViewSnapshots } = get()
    if (dmViewSnapshots.has(conversationId)) return
    const live = dms.get(conversationId)
    if (!live || live.unreadCount === 0 || !live.firstUnreadMessageId) return
    const next = new Map(dmViewSnapshots)
    next.set(conversationId, {
      unreadCount: live.unreadCount,
      firstUnreadMessageId: live.firstUnreadMessageId,
      lastReadAt: live.lastReadAt
    })
    set({ dmViewSnapshots: next })
  },

  clearChannelView: (channelId) => {
    const { channelViewSnapshots } = get()
    if (!channelViewSnapshots.has(channelId)) return
    const next = new Map(channelViewSnapshots)
    next.delete(channelId)
    set({ channelViewSnapshots: next })
  },

  clearDmView: (conversationId) => {
    const { dmViewSnapshots } = get()
    if (!dmViewSnapshots.has(conversationId)) return
    const next = new Map(dmViewSnapshots)
    next.delete(conversationId)
    set({ dmViewSnapshots: next })
  },

  getServerUnread: (serverId, getEffective) => {
    const { channels, channelToServer } = get()
    let mentions = 0
    let unread = false
    for (const [channelId, sid] of channelToServer) {
      if (sid !== serverId) continue
      const rs = channels.get(channelId)
      if (!rs) continue
      const badge = computeChannelBadge(rs, getEffective(channelId, serverId))
      if (badge.hasIndicator) unread = true
      mentions += badge.mentionCount
    }
    return { unread, mentions }
  }
}))
