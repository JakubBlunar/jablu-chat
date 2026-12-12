import { cacheSession, readStructure } from './db'
import { channelKey, evictContext } from './messageCache'
import type { Channel, ChannelCategory, ForumPost, ForumSortOrder } from '@chat/shared'

/**
 * The shape of a server that the sidebar needs. Kept structurally loose so the
 * cache does not have to import the store's augmented `Server` type.
 */
export type CachedServerList = { servers: unknown[]; updatedAt: number }

export type CachedChannels = {
  channels: Channel[]
  categories: ChannelCategory[]
  updatedAt: number
}

/** Channel id to the wire form of its permission bitfield. */
export type CachedPermissions = { permissions: Record<string, string>; updatedAt: number }

/** First roster page for one server. Presence is not part of this snapshot. */
export type CachedRoster = {
  members: unknown[]
  roles: unknown[]
  nextCursor: string | null
  updatedAt: number
}

/** Last unfiltered forum page. Search, tags, and a non-default filter are not stored. */
export type CachedForumPage = {
  posts: ForumPost[]
  hasMore: boolean
  nextCursor: string | null
  sortOrder: ForumSortOrder
  updatedAt: number
}

export type StructureKind = 'servers' | 'channels' | 'permissions' | 'roster' | 'forum'

type Listener = (kind: StructureKind, serverId: string | null, value: unknown | null) => void

const listeners = new Set<Listener>()

export function onStructureChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(kind: StructureKind, serverId: string | null, value: unknown | null) {
  for (const listener of listeners) {
    try {
      listener(kind, serverId, value)
    } catch {
      // A failing persistence listener must not break navigation.
    }
  }
}

let serverList: CachedServerList | null = null
const channelsByServer = new Map<string, CachedChannels>()
const permissionsByServer = new Map<string, CachedPermissions>()
const rostersByServer = new Map<string, CachedRoster>()
const forumsByChannel = new Map<string, CachedForumPage>()

export function putServerList(servers: unknown[], updatedAt = Date.now()): void {
  serverList = { servers, updatedAt }
  emit('servers', null, serverList)
}

export function getServerList(): CachedServerList | null {
  return serverList
}

export function putChannels(
  serverId: string,
  channels: Channel[],
  categories: ChannelCategory[],
  updatedAt = Date.now()
): void {
  const entry: CachedChannels = { channels, categories, updatedAt }
  channelsByServer.set(serverId, entry)
  emit('channels', serverId, entry)
}

export function getChannels(serverId: string): CachedChannels | null {
  return channelsByServer.get(serverId) ?? null
}

export function putPermissions(serverId: string, permissions: Record<string, string>, updatedAt = Date.now()): void {
  const entry: CachedPermissions = { permissions, updatedAt }
  permissionsByServer.set(serverId, entry)
  emit('permissions', serverId, entry)
}

export function getPermissions(serverId: string): CachedPermissions | null {
  return permissionsByServer.get(serverId) ?? null
}

export function putRoster(
  serverId: string,
  members: unknown[],
  roles: unknown[],
  nextCursor: string | null,
  updatedAt = Date.now()
): void {
  const entry: CachedRoster = { members, roles, nextCursor, updatedAt }
  rostersByServer.set(serverId, entry)
  emit('roster', serverId, entry)
}

export function getRoster(serverId: string): CachedRoster | null {
  return rostersByServer.get(serverId) ?? null
}

export function putForumPage(
  channelId: string,
  posts: ForumPost[],
  hasMore: boolean,
  nextCursor: string | null,
  sortOrder: ForumSortOrder,
  updatedAt = Date.now()
): void {
  const entry: CachedForumPage = { posts, hasMore, nextCursor, sortOrder, updatedAt }
  forumsByChannel.set(channelId, entry)
  emit('forum', channelId, entry)
}

export function getForumPage(channelId: string): CachedForumPage | null {
  return forumsByChannel.get(channelId) ?? null
}

export function forumChannelIds(): string[] {
  return [...forumsByChannel.keys()]
}

export function evictForumPage(channelId: string): void {
  if (!forumsByChannel.delete(channelId)) return
  emit('forum', channelId, null)
}

/** Forget a server entirely, e.g. after leaving it or on a 403. */
export function evictServer(serverId: string): void {
  channelsByServer.delete(serverId)
  emit('channels', serverId, null)
  permissionsByServer.delete(serverId)
  emit('permissions', serverId, null)
  rostersByServer.delete(serverId)
  emit('roster', serverId, null)
}

/** Called only after membership loss or a definitive access failure. */
export function forgetServerHistory(serverId: string) {
  const session = cacheSession()
  const forget = (ids: Iterable<string>) => {
    for (const id of ids) evictContext(channelKey(id))
  }
  const knownChannels = getChannels(serverId)?.channels.map((channel) => channel.id) ?? []
  forget(knownChannels)
  for (const id of knownChannels) evictForumPage(id)
  forget(Object.keys(getPermissions(serverId)?.permissions ?? {}))
  const stored = Promise.all([
    readStructure<CachedChannels>('channels:' + serverId),
    readStructure<Record<string, string>>('permissions:' + serverId)
  ])
  evictServer(serverId)
  void stored.then(([channels, permissions]) => {
    if (cacheSession() !== session || getPermissions(serverId)) return
    const ids = new Set([...(channels?.channels.map((channel) => channel.id) ?? []), ...Object.keys(permissions ?? {})])
    forget(ids)
    for (const id of ids) evictForumPage(id)
  })
}

export function clearStructureCache(notify = true): void {
  const serverIds = new Set([...channelsByServer.keys(), ...permissionsByServer.keys(), ...rostersByServer.keys()])
  const forumIds = [...forumsByChannel.keys()]
  serverList = null
  channelsByServer.clear()
  permissionsByServer.clear()
  rostersByServer.clear()
  forumsByChannel.clear()
  if (!notify) return
  emit('servers', null, null)
  for (const serverId of serverIds) {
    emit('channels', serverId, null)
    emit('permissions', serverId, null)
    emit('roster', serverId, null)
  }
  for (const channelId of forumIds) emit('forum', channelId, null)
}
