import { getIsStandalone } from '@/hooks/usePwaInstall'
import { isDesktop } from '@/lib/desktop'
import { clearCacheDb, deleteStructure, initCacheDb, retireCacheSession, writeStructure } from './db'
import { isHydrating } from './hydrate'
import { startMessageMirror } from './messageDiskMirror'
import { getChannels, getForumPage, getPermissions, getRoster, getServerList, onStructureChange, type StructureKind } from './structureCache'

/** Longest a write may sit unflushed when the browser never goes idle. */
const FLUSH_TIMEOUT_MS = 2000

let messageMirror: ReturnType<typeof startMessageMirror> | null = null
const pendingStructureKeys = new Set<string>()
let flushHandle: number | null = null

function structureKey(kind: StructureKind, serverId: string | null): string {
  return kind === 'servers' ? 'servers' : `${kind}:${serverId}`
}

function scheduleFlush() {
  if (flushHandle !== null) return

  const run = () => {
    flushHandle = null
    void flush()
  }

  // Persisting is never urgent, so it waits for the browser to be free.
  if (typeof requestIdleCallback === 'function') {
    flushHandle = requestIdleCallback(run, { timeout: FLUSH_TIMEOUT_MS }) as unknown as number
  } else {
    flushHandle = setTimeout(run, FLUSH_TIMEOUT_MS) as unknown as number
  }
}

async function flush() {
  const session = stopListening
  messageMirror?.flushAll()
  const structureKeys = [...pendingStructureKeys]
  pendingStructureKeys.clear()

  for (const key of structureKeys) {
    if (session !== stopListening) return
    const value = readStructureFromMemory(key)
    if (value === null) {
      await deleteStructure(key)
      continue
    }
    await writeStructure(key, value)
  }
}

function readStructureFromMemory(key: string): unknown | null {
  if (key === 'servers') return getServerList()?.servers ?? null
  const [kind, serverId] = key.split(':')
  if (kind === 'channels') {
    const entry = getChannels(serverId)
    return entry ? { channels: entry.channels, categories: entry.categories } : null
  }
  if (kind === 'permissions') return getPermissions(serverId)?.permissions ?? null
  if (kind === 'roster') {
    const entry = getRoster(serverId)
    return entry ? { members: entry.members, roles: entry.roles, nextCursor: entry.nextCursor } : null
  }
  if (kind === 'forum') {
    const entry = getForumPage(serverId)
    return entry
      ? { posts: entry.posts, hasMore: entry.hasMore, nextCursor: entry.nextCursor, sortOrder: entry.sortOrder }
      : null
  }
  return null
}

let stopListening: (() => void) | null = null

/**
 * Start mirroring the in-memory caches to disk.
 *
 * Persistent storage is only requested on desktop and installed PWA. In a
 * plain browser tab the cache still works, it is just evictable, which is the
 * right trade for storage the user did not opt into.
 */
export async function startCachePersistence(userId: string | null): Promise<void> {
  stopCachePersistence()

  if (!userId) return

  if ((isDesktop || getIsStandalone()) && typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {})
  }

  // Requests can finish while IndexedDB is opening. Collect their keys immediately,
  // then flush only after the database has been bound to this session.
  let ready = false
  messageMirror = startMessageMirror(() => {
    if (ready) scheduleFlush()
  }, isHydrating)
  const offStructure = onStructureChange((kind, serverId, value) => {
    if (isHydrating()) return
    const key = structureKey(kind, serverId)
    if (value === null) {
      pendingStructureKeys.delete(key)
      void deleteStructure(key)
      return
    }
    pendingStructureKeys.add(key)
    if (ready) scheduleFlush()
  })

  const unsubscribe = () => {
    messageMirror?.stop()
    messageMirror = null
    offStructure()
  }
  stopListening = unsubscribe
  await initCacheDb(userId)
  if (stopListening !== unsubscribe) return
  ready = true
  scheduleFlush()
}

export function stopCachePersistence(): void {
  retireCacheSession()
  stopListening?.()
  stopListening = null
  pendingStructureKeys.clear()
  if (flushHandle === null) return
  if (typeof cancelIdleCallback === 'function') cancelIdleCallback(flushHandle)
  else clearTimeout(flushHandle)
  flushHandle = null
}

/** Wipe both halves of the cache. Called on sign-out. */
export async function purgeCache(): Promise<void> {
  stopCachePersistence()
  await clearCacheDb()
}
