import type { Role, ServerProfile } from '@chat/shared'
import { create } from 'zustand'
import { api } from '@/lib/api'
import { createActiveResourceRequest } from '@/lib/activeResourceRequest'
import { hydrateRosterFromDisk } from '@/lib/cache/hydrate'
import { getRoster, putRoster } from '@/lib/cache/structureCache'

export type Member = {
  userId: string
  serverId: string
  displayName?: string | null
  bio?: string | null
  note?: string | null
  timezone?: string | null
  sentence?: string | null
  avatarUrl?: string | null
  introDismissed?: boolean
  roleIds: string[]
  joinedAt: string
  mutedUntil?: string | null
  mutedReason?: string | null
  mutedById?: string | null
  onboardingCompleted?: boolean
  roles?: Role[]
  user: {
    id: string
    username: string
    displayName: string | null
    email?: string
    avatarUrl: string | null
    bio: string | null
    isBot?: boolean
    status?: string
    customStatus?: string | null
  }
}

export function getTopRole(member: Pick<Member, 'roles'>): Role | undefined {
  if (!member.roles || member.roles.length === 0) return undefined
  const nonDefault = member.roles.filter((r) => !r.isDefault)
  if (nonDefault.length === 0) return member.roles[0]
  return nonDefault.reduce((top, r) => (r.position > top.position ? r : top), nonDefault[0])
}

export function getRoleColor(member: Member): string | null {
  if (!member.roles || member.roles.length === 0) return null
  const withColor = member.roles.filter((r) => r.color)
  if (withColor.length === 0) return null
  return withColor.reduce((best, r) => (r.position > best.position || (r.position === best.position && r.id < best.id) ? r : best), withColor[0]).color
}

type MemberState = {
  members: Member[]
  onlineUserIds: Set<string>
  realtimeStatuses: Map<string, string>
  isLoading: boolean
  rosterServerId: string | null
  rosterCursor: string | null
  rosterRoles: Role[]
  loadedServerId: string | null
  clear: () => void
  fetchMembers: (serverId: string) => Promise<void>
  loadMoreMembers: () => Promise<void>
  addMember: (member: Member) => void
  removeMember: (serverId: string, userId: string) => void
  updateMemberRoles: (serverId: string, userId: string, roleIds: string[], roles?: Role[]) => void
  updateMemberTimeout: (
    serverId: string,
    userId: string,
    mutedUntil: string | null,
    mutedReason?: string | null,
    mutedById?: string | null
  ) => void
  updateMemberOnboarding: (serverId: string, userId: string, completed: boolean) => void
  updateRoleInMembers: (role: Role) => void
  removeRoleFromMembers: (serverId: string, roleId: string) => void
  initOnlineUsers: (userIds: string[]) => void
  setUserOnline: (userId: string) => void
  setUserOffline: (userId: string) => void
  setUserStatus: (userId: string, status: string) => void
  setUserCustomStatus: (userId: string, customStatus: string | null) => void
  updateUserProfile: (userId: string, data: Partial<Member['user']>) => void
  updateServerProfile: (serverId: string, userId: string, profile: ServerProfile) => void
  saveServerProfile: (serverId: string, userId: string, profile: Partial<ServerProfile>) => Promise<void>
  mergeFriendsPresence: (onlineFriendIds: string[], friendStatuses?: Record<string, string>) => void
  resolveStatus: (userId: string) => string
}

function normalizeMember(raw: unknown): Member {
  const m = raw as Record<string, unknown>
  const roles = m.roles as Array<{ role?: Role; id?: string }> | undefined
  let normalizedRoles: Role[] | undefined
  let roleIds: string[]

  if (Array.isArray(roles) && roles.length > 0 && roles[0] && typeof roles[0] === 'object' && 'role' in roles[0]) {
    normalizedRoles = roles.map((r) => r.role as Role)
    roleIds = normalizedRoles.map((r) => r.id)
  } else if (Array.isArray(roles)) {
    normalizedRoles = roles as unknown as Role[]
    roleIds = normalizedRoles.map((r) => r.id)
  } else {
    normalizedRoles = undefined
    roleIds = (m.roleIds as string[]) ?? []
  }

  return {
    ...m,
    roleIds,
    roles: normalizedRoles,
  } as Member
}

type RosterPage = { members: Member[]; roles: Role[]; nextCursor: string | null }

function membersFromRoster(page: RosterPage): Member[] {
  const roles = new Map(page.roles.map((role) => [role.id, role]))
  return page.members.map((member) => normalizeMember({
    ...member,
    roles: member.roleIds.map((id) => roles.get(id)).filter(Boolean)
  }))
}

function withLiveStatus(members: Member[], statuses: Map<string, string>): Member[] {
  if (statuses.size === 0) return members
  return members.map((member) => {
    const live = statuses.get(member.userId)
    return live ? { ...member, user: { ...member.user, status: live } } : member
  })
}

/** A stored roster is a snapshot. Only a status the socket has reported counts as live. */
function rosterForScreen(members: Member[], statuses: Map<string, string>): Member[] {
  return members.map((member) => {
    const live = statuses.get(member.userId)
    if (live) return { ...member, user: { ...member.user, status: live } }
    if (!member.user.status) return member
    const user = { ...member.user }
    delete user.status
    return { ...member, user }
  })
}

const memberRequests = createActiveResourceRequest<{ members: Member[]; roles: Role[]; nextCursor: string | null }>()
let rosterLoad: Promise<void> | null = null

export const useMemberStore = create<MemberState>((set, get) => ({
  members: [],
  onlineUserIds: new Set(),
  realtimeStatuses: new Map(),
  isLoading: false,
  rosterServerId: null,
  rosterCursor: null,
  rosterRoles: [],
  loadedServerId: null,
  clear: () => {
    memberRequests.cancel()
    set({
      members: [],
      onlineUserIds: new Set(),
      realtimeStatuses: new Map(),
      isLoading: false,
      loadedServerId: null,
      rosterServerId: null,
      rosterCursor: null,
      rosterRoles: []
    })
  },

  fetchMembers: async (serverId) => {
    const showCachedRoster = () => {
      const state = get()
      const cached = getRoster(serverId)
      if (state.rosterServerId === serverId && state.members.length > 0) return
      if (state.rosterServerId === serverId && !cached) return
      set({
        members: cached ? rosterForScreen(cached.members as Member[], state.realtimeStatuses) : [],
        rosterRoles: (cached?.roles as Role[]) ?? [],
        rosterCursor: cached?.nextCursor ?? null,
        rosterServerId: serverId,
        loadedServerId: serverId,
        isLoading: true
      })
    }
    showCachedRoster()
    if (!getRoster(serverId)) {
      await hydrateRosterFromDisk(serverId)
      // A newer switch happened while this page was being read.
      if (get().rosterServerId !== serverId) return
      showCachedRoster()
    }
    return memberRequests.run(serverId, async (signal) => {
      const page = await api.get<RosterPage>(`/api/servers/${serverId}/roster`, { signal })
      signal.throwIfAborted()
      return { members: membersFromRoster(page), roles: page.roles, nextCursor: page.nextCursor }
    }, {
      start: () => set({ isLoading: true, loadedServerId: serverId, rosterCursor: null }),
      commit: (page) => {
        // A slower response for a server the user already left must not replace
        // the list now on screen.
        if (get().rosterServerId !== serverId) return
        putRoster(serverId, page.members, page.roles, page.nextCursor)
        set({
          members: withLiveStatus(page.members, get().realtimeStatuses),
          isLoading: false,
          rosterServerId: serverId,
          rosterCursor: page.nextCursor,
          rosterRoles: page.roles,
          loadedServerId: serverId
        })
      },
      fail: () => {
        if (get().rosterServerId === serverId) set({ isLoading: false })
      }
    })
  },

  loadMoreMembers: () => {
    const { rosterCursor, rosterServerId } = get()
    if (!rosterCursor || !rosterServerId || rosterLoad) return rosterLoad ?? Promise.resolve()
    const cursor = rosterCursor
    const serverId = rosterServerId
    const task = (async () => {
      const page = await api.get<RosterPage>(`/api/servers/${serverId}/roster?after=${encodeURIComponent(cursor)}`)
      if (get().rosterServerId !== serverId || get().rosterCursor !== cursor) return
      const more = withLiveStatus(membersFromRoster(page), get().realtimeStatuses)
      const seen = new Set(get().members.map((member) => member.userId))
      set({
        members: [...get().members, ...more.filter((member) => !seen.has(member.userId))],
        rosterCursor: page.nextCursor,
        rosterRoles: page.roles
      })
    })()
    rosterLoad = task
    void task.finally(() => {
      if (rosterLoad === task) rosterLoad = null
    })
    return task
  },

  addMember: (member) =>
    set((s) => {
      if (s.members.some((m) => m.userId === member.userId && m.serverId === member.serverId)) return s
      return { members: [...s.members, normalizeMember(member)] }
    }),

  removeMember: (serverId, userId) =>
    set((s) => ({
      members: s.members.filter((m) => !(m.serverId === serverId && m.userId === userId))
    })),

  updateMemberRoles: (serverId, userId, roleIds, roles) =>
    set((s) => ({
      members: s.members.map((m) =>
        m.serverId === serverId && m.userId === userId
          ? { ...m, roleIds, ...(roles ? { roles } : {}) }
          : m
      )
    })),

  updateMemberTimeout: (serverId, userId, mutedUntil, mutedReason, mutedById) =>
    set((s) => ({
      members: s.members.map((m) =>
        m.serverId === serverId && m.userId === userId
          ? {
              ...m,
              mutedUntil,
              // Only overwrite reason/actor when the caller provides them so
              // callers that just refresh the expiry don't wipe metadata.
              ...(mutedReason !== undefined ? { mutedReason } : {}),
              ...(mutedById !== undefined ? { mutedById } : {})
            }
          : m
      )
    })),

  updateMemberOnboarding: (serverId, userId, completed) =>
    set((s) => ({
      members: s.members.map((m) =>
        m.serverId === serverId && m.userId === userId ? { ...m, onboardingCompleted: completed } : m
      )
    })),

  updateRoleInMembers: (role) =>
    set((s) => ({
      members: s.members.map((m) => {
        if (!m.roles) return m
        const idx = m.roles.findIndex((r) => r.id === role.id)
        if (idx === -1) return m
        const newRoles = [...m.roles]
        newRoles[idx] = role
        return { ...m, roles: newRoles }
      })
    })),

  removeRoleFromMembers: (serverId, roleId) =>
    set((s) => ({
      members: s.members.map((m) => {
        if (m.serverId !== serverId) return m
        if (!m.roleIds.includes(roleId)) return m
        return {
          ...m,
          roleIds: m.roleIds.filter((id) => id !== roleId),
          roles: m.roles?.filter((r) => r.id !== roleId)
        }
      })
    })),

  initOnlineUsers: (userIds) => set(() => ({ onlineUserIds: new Set(userIds) })),

  setUserOnline: (userId) =>
    set((s) => {
      if (s.onlineUserIds.has(userId) && s.realtimeStatuses.get(userId) === 'online') return s
      const next = s.onlineUserIds.has(userId) ? s.onlineUserIds : new Set(s.onlineUserIds).add(userId)
      const rt = new Map(s.realtimeStatuses)
      rt.set(userId, 'online')
      return { onlineUserIds: next, realtimeStatuses: rt }
    }),

  setUserOffline: (userId) =>
    set((s) => {
      if (!s.onlineUserIds.has(userId) && !s.realtimeStatuses.has(userId)) return s
      const next = s.onlineUserIds.has(userId) ? new Set(s.onlineUserIds) : s.onlineUserIds
      if (next !== s.onlineUserIds) next.delete(userId)
      const rt = new Map(s.realtimeStatuses)
      rt.delete(userId)
      return { onlineUserIds: next, realtimeStatuses: rt }
    }),

  setUserStatus: (userId, status) =>
    set((s) => {
      const wasOnline = s.onlineUserIds.has(userId)
      const isOnline = status === 'offline' ? false
        : status === 'online' || status === 'idle' || status === 'dnd' ? true : wasOnline
      const statusChanged = s.realtimeStatuses.get(userId) !== status
      const memberChanged = s.members.some((m) => m.userId === userId && m.user.status !== status)
      if (!statusChanged && wasOnline === isOnline && !memberChanged) return s
      const rt = statusChanged ? new Map(s.realtimeStatuses).set(userId, status) : s.realtimeStatuses
      const nextOnline = wasOnline === isOnline ? s.onlineUserIds : new Set(s.onlineUserIds)
      if (wasOnline !== isOnline) {
        if (isOnline) nextOnline.add(userId)
        else nextOnline.delete(userId)
      }
      return {
        onlineUserIds: nextOnline,
        realtimeStatuses: rt,
        members: memberChanged
          ? s.members.map((m) => (m.userId === userId && m.user.status !== status ? { ...m, user: { ...m.user, status } } : m))
          : s.members
      }
    }),

  setUserCustomStatus: (userId: string, customStatus: string | null) =>
    set((s) => ({
      members: s.members.map((m) => (m.userId === userId ? { ...m, user: { ...m.user, customStatus } } : m))
    })),

  updateUserProfile: (userId, data) =>
    set((s) => ({
      members: s.members.map((m) => (m.userId === userId ? { ...m, user: { ...m.user, ...data } } : m))
    })),

  updateServerProfile: (serverId, userId, profile) =>
    set((s) => ({
      members: s.members.map((m) => m.serverId === serverId && m.userId === userId ? { ...m, ...profile } : m)
    })),

  saveServerProfile: async (serverId, userId, profile) => {
    const updated = await api.patch<ServerProfile>(`/api/servers/${serverId}/members/${userId}/profile`, profile)
    get().updateServerProfile(serverId, userId, updated)
  },

  mergeFriendsPresence: (onlineFriendIds, friendStatuses) =>
    set((s) => {
      const next = new Set(s.onlineUserIds)
      const rt = new Map(s.realtimeStatuses)
      for (const fid of onlineFriendIds) {
        next.add(fid)
        rt.set(fid, friendStatuses?.[fid] ?? 'online')
      }
      return { onlineUserIds: next, realtimeStatuses: rt }
    }),

  resolveStatus: (userId) => {
    const { onlineUserIds, realtimeStatuses } = get()
    const rt = realtimeStatuses.get(userId)
    if (rt === 'offline') return 'offline'
    if (!onlineUserIds.has(userId)) return 'offline'
    if (rt === 'idle' || rt === 'dnd' || rt === 'online') return rt
    return 'online'
  }
}))
