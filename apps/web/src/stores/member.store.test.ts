import { clearStructureCache, putRoster } from '@/lib/cache/structureCache'
import { useMemberStore, getTopRole, getRoleColor } from './member.store'
import type { Member } from './member.store'
import type { Role } from '@chat/shared'

jest.mock('@/lib/api', () => ({
  api: { get: jest.fn() }
}))

import { api } from '@/lib/api'
const mockGet = jest.mocked(api.get)

function makeRole(overrides: Partial<Role> = {}): Role {
  return {
    id: 'r1',
    serverId: 's1',
    name: 'Member',
    color: null,
    position: 0,
    permissions: '0',
    isDefault: false,
    selfAssignable: false,
    isAdmin: false,
    ...overrides
  } as Role
}

function makeMember(overrides: Partial<Member> = {}): Member {
  return {
    userId: 'u1',
    serverId: 's1',
    roleIds: [],
    joinedAt: '2024-01-01T00:00:00Z',
    user: {
      id: 'u1',
      username: 'alice',
      displayName: null,
      avatarUrl: null,
      bio: null
    },
    ...overrides
  }
}

function resetStore() {
  useMemberStore.setState({
    members: [],
    onlineUserIds: new Set(),
    realtimeStatuses: new Map(),
    isLoading: false,
    loadedServerId: null,
    rosterServerId: null,
    rosterCursor: null,
    rosterRoles: []
  })
  clearStructureCache(false)
}

beforeEach(() => {
  resetStore()
  jest.clearAllMocks()
})

describe('getTopRole', () => {
  it('returns undefined when member has no roles', () => {
    expect(getTopRole(makeMember())).toBeUndefined()
    expect(getTopRole(makeMember({ roles: [] }))).toBeUndefined()
  })

  it('returns the highest-position non-default role', () => {
    const roles = [
      makeRole({ id: 'r1', position: 1, isDefault: false }),
      makeRole({ id: 'r2', position: 3, isDefault: false }),
      makeRole({ id: 'r3', position: 2, isDefault: false })
    ]
    expect(getTopRole(makeMember({ roles }))?.id).toBe('r2')
  })

  it('falls back to first role when all are default', () => {
    const roles = [
      makeRole({ id: 'default', position: 0, isDefault: true })
    ]
    expect(getTopRole(makeMember({ roles }))?.id).toBe('default')
  })

  it('ignores default roles when non-default exist', () => {
    const roles = [
      makeRole({ id: 'default', position: 10, isDefault: true }),
      makeRole({ id: 'mod', position: 5, isDefault: false })
    ]
    expect(getTopRole(makeMember({ roles }))?.id).toBe('mod')
  })
})

describe('getRoleColor', () => {
  it('returns null when member has no roles', () => {
    expect(getRoleColor(makeMember())).toBeNull()
    expect(getRoleColor(makeMember({ roles: [] }))).toBeNull()
  })

  it('returns null when no roles have color', () => {
    const roles = [makeRole({ color: null })]
    expect(getRoleColor(makeMember({ roles }))).toBeNull()
  })

  it('returns the highest-position role color', () => {
    const roles = [
      makeRole({ id: 'r1', color: '#ff0000', position: 1 }),
      makeRole({ id: 'r2', color: '#00ff00', position: 3 }),
      makeRole({ id: 'r3', color: null, position: 5 })
    ]
    expect(getRoleColor(makeMember({ roles }))).toBe('#00ff00')
  })
})

describe('useMemberStore', () => {
  describe('normalizeMember (via addMember)', () => {
    it('handles { role: Role } wire format', () => {
      const raw = {
        userId: 'u1', serverId: 's1', joinedAt: '2024-01-01T00:00:00Z',
        user: { id: 'u1', username: 'alice', displayName: null, avatarUrl: null, bio: null },
        roles: [{ role: makeRole({ id: 'r1' }) }]
      }

      useMemberStore.getState().addMember(raw as any)
      const member = useMemberStore.getState().members[0]

      expect(member.roleIds).toEqual(['r1'])
      expect(member.roles![0].id).toBe('r1')
    })

    it('handles flat Role[] wire format', () => {
      const raw = {
        userId: 'u1', serverId: 's1', joinedAt: '2024-01-01T00:00:00Z',
        user: { id: 'u1', username: 'alice', displayName: null, avatarUrl: null, bio: null },
        roles: [makeRole({ id: 'r2' })]
      }

      useMemberStore.getState().addMember(raw as any)
      const member = useMemberStore.getState().members[0]

      expect(member.roleIds).toEqual(['r2'])
    })

    it('falls back to roleIds when roles is undefined', () => {
      const raw = {
        userId: 'u1', serverId: 's1', joinedAt: '2024-01-01T00:00:00Z',
        roleIds: ['r3', 'r4'],
        user: { id: 'u1', username: 'alice', displayName: null, avatarUrl: null, bio: null }
      }

      useMemberStore.getState().addMember(raw as any)
      const member = useMemberStore.getState().members[0]

      expect(member.roleIds).toEqual(['r3', 'r4'])
      expect(member.roles).toBeUndefined()
    })
  })

  describe('addMember', () => {
    it('prevents duplicate members', () => {
      const member = makeMember()
      useMemberStore.getState().addMember(member)
      useMemberStore.getState().addMember(member)

      expect(useMemberStore.getState().members).toHaveLength(1)
    })
  })

  describe('removeMember', () => {
    it('removes the member by serverId and userId', () => {
      useMemberStore.setState({ members: [makeMember()] })
      useMemberStore.getState().removeMember('s1', 'u1')

      expect(useMemberStore.getState().members).toHaveLength(0)
    })
  })

  describe('resolveStatus', () => {
    it('returns "offline" when user is not in onlineUserIds', () => {
      expect(useMemberStore.getState().resolveStatus('u1')).toBe('offline')
    })

    it('returns "online" when user is online with no explicit status', () => {
      useMemberStore.setState({
        onlineUserIds: new Set(['u1']),
        realtimeStatuses: new Map()
      })
      expect(useMemberStore.getState().resolveStatus('u1')).toBe('online')
    })

    it('returns realtime status when available', () => {
      useMemberStore.setState({
        onlineUserIds: new Set(['u1']),
        realtimeStatuses: new Map([['u1', 'dnd']])
      })
      expect(useMemberStore.getState().resolveStatus('u1')).toBe('dnd')
    })

    it('returns "online" for unknown status strings', () => {
      useMemberStore.setState({
        onlineUserIds: new Set(['u1']),
        realtimeStatuses: new Map([['u1', 'unknown_status']])
      })
      expect(useMemberStore.getState().resolveStatus('u1')).toBe('online')
    })

    it('returns "offline" when realtimeStatuses is offline even if still in onlineUserIds', () => {
      useMemberStore.setState({
        onlineUserIds: new Set(['u1']),
        realtimeStatuses: new Map([['u1', 'offline']])
      })
      expect(useMemberStore.getState().resolveStatus('u1')).toBe('offline')
    })
  })

  describe('fetchMembers', () => {
    it('merges realtime statuses into fetched members', async () => {
      useMemberStore.setState({
        realtimeStatuses: new Map([['u1', 'dnd']])
      })
      mockGet.mockResolvedValue({ members: [{
        userId: 'u1', serverId: 's1', joinedAt: '2024-01-01',
        roleIds: [],
        user: { id: 'u1', username: 'alice', displayName: null, avatarUrl: null, bio: null }
      }], roles: [], nextCursor: null })

      await useMemberStore.getState().fetchMembers('s1')

      const member = useMemberStore.getState().members[0]
      expect(member.user.status).toBe('dnd')
      expect(useMemberStore.getState().isLoading).toBe(false)
      expect(useMemberStore.getState().loadedServerId).toBe('s1')
    })

    it('does not apply a slower response for a server the user already left', async () => {
      let resolveFirst: (value: unknown) => void = () => {}
      mockGet.mockImplementation((url: string) => {
        if (url.includes('/s1/')) {
          return new Promise((resolve) => {
            resolveFirst = resolve
          })
        }
        return Promise.resolve({ members: [
          {
            userId: 'u2',
            serverId: 's2',
            joinedAt: '2024-01-01',
            roleIds: [],
            user: { id: 'u2', username: 'bob', displayName: null, avatarUrl: null, bio: null }
          }
        ], roles: [], nextCursor: null })
      })

      const first = useMemberStore.getState().fetchMembers('s1')
      const second = useMemberStore.getState().fetchMembers('s2')
      await second

      resolveFirst([
        {
          userId: 'u1',
          serverId: 's1',
          joinedAt: '2024-01-01',
          roleIds: [],
          user: { id: 'u1', username: 'alice', displayName: null, avatarUrl: null, bio: null }
        }
      ])
      await first

      expect(useMemberStore.getState().loadedServerId).toBe('s2')
      expect(useMemberStore.getState().members).toHaveLength(1)
      expect(useMemberStore.getState().members[0].userId).toBe('u2')
    })

    it('shows the next server’s cached page instead of the previous server’s names', () => {
      useMemberStore.setState({
        members: [makeMember({ userId: 'u1', serverId: 's1' })],
        rosterServerId: 's1'
      })
      putRoster('s2', [makeMember({
        userId: 'u2',
        serverId: 's2',
        user: { id: 'u2', username: 'bob', displayName: null, avatarUrl: null, bio: null, status: 'online' }
      })], [], null)
      mockGet.mockReturnValue(new Promise(() => {}))

      void useMemberStore.getState().fetchMembers('s2')

      expect(useMemberStore.getState().members.map((member) => member.userId)).toEqual(['u2'])
      expect(useMemberStore.getState().members[0].user.status).toBeUndefined()
    })

    it('clears the previous server when the next one has no cached page', () => {
      useMemberStore.setState({
        members: [makeMember({ userId: 'u1', serverId: 's1' })],
        rosterServerId: 's1'
      })
      mockGet.mockReturnValue(new Promise(() => {}))

      void useMemberStore.getState().fetchMembers('s2')

      expect(useMemberStore.getState().members).toEqual([])
      expect(useMemberStore.getState().rosterServerId).toBe('s2')
    })

    it('keeps a live status the socket has already reported', () => {
      useMemberStore.setState({
        members: [makeMember()],
        rosterServerId: 's1',
        realtimeStatuses: new Map([['u2', 'dnd']])
      })
      putRoster('s2', [makeMember({
        userId: 'u2',
        serverId: 's2',
        user: { id: 'u2', username: 'bob', displayName: null, avatarUrl: null, bio: null, status: 'online' }
      })], [], null)
      mockGet.mockReturnValue(new Promise(() => {}))

      void useMemberStore.getState().fetchMembers('s2')

      expect(useMemberStore.getState().members[0].user.status).toBe('dnd')
    })

    it('resets isLoading on error', async () => {
      mockGet.mockRejectedValue(new Error('fail'))

      await expect(useMemberStore.getState().fetchMembers('s1')).rejects.toThrow()
      expect(useMemberStore.getState().isLoading).toBe(false)
    })

    it('stops after the first roster page and loads the next page only when asked', async () => {
      const role = makeRole()
      mockGet.mockResolvedValueOnce({ members: [makeMember({ roleIds: ['r1'] })], roles: [role], nextCursor: 'u1' })
        .mockResolvedValueOnce({ members: [makeMember({ userId: 'u2', roleIds: ['r1'] })], roles: [role], nextCursor: null })
      await useMemberStore.getState().fetchMembers('s1')
      expect(mockGet).toHaveBeenCalledTimes(1)
      expect(mockGet).toHaveBeenCalledWith('/api/servers/s1/roster', { signal: expect.any(AbortSignal) })
      expect(useMemberStore.getState().members).toHaveLength(1)
      expect(useMemberStore.getState().rosterCursor).toBe('u1')
      await useMemberStore.getState().loadMoreMembers()
      expect(mockGet).toHaveBeenLastCalledWith('/api/servers/s1/roster?after=u1')
      expect(useMemberStore.getState().members).toHaveLength(2)
      expect(useMemberStore.getState().members[1].roles).toEqual([role])
      expect(useMemberStore.getState().rosterCursor).toBeNull()
    })
  })

  describe('setUserOnline / setUserOffline', () => {
    it('does not notify subscribers for duplicate online/offline events', () => {
      useMemberStore.getState().setUserOnline('u1')
      const onChange = jest.fn()
      const unsubscribe = useMemberStore.subscribe(onChange)

      useMemberStore.getState().setUserOnline('u1')
      expect(onChange).not.toHaveBeenCalled()
      useMemberStore.getState().setUserOffline('u1')
      expect(onChange).toHaveBeenCalledTimes(1)
      useMemberStore.getState().setUserOffline('u1')
      expect(onChange).toHaveBeenCalledTimes(1)
      unsubscribe()
    })

    it('adds and removes user from onlineUserIds', () => {
      useMemberStore.getState().setUserOnline('u1')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(true)
      expect(useMemberStore.getState().realtimeStatuses.get('u1')).toBe('online')

      useMemberStore.getState().setUserOffline('u1')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(false)
      expect(useMemberStore.getState().realtimeStatuses.has('u1')).toBe(false)
    })
  })

  describe('setUserStatus', () => {
    beforeEach(() => {
      resetStore()
    })

    it('removes user from onlineUserIds when status is offline', () => {
      useMemberStore.setState({ onlineUserIds: new Set(['u1']) })
      useMemberStore.getState().setUserStatus('u1', 'offline')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(false)
      expect(useMemberStore.getState().realtimeStatuses.get('u1')).toBe('offline')
    })

    it('adds user to onlineUserIds when returning to online', () => {
      useMemberStore.setState({
        onlineUserIds: new Set(),
        realtimeStatuses: new Map([['u1', 'offline']])
      })
      useMemberStore.getState().setUserStatus('u1', 'online')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(true)
      expect(useMemberStore.getState().realtimeStatuses.get('u1')).toBe('online')
    })

    it('adds user to onlineUserIds for idle and dnd', () => {
      useMemberStore.setState({ onlineUserIds: new Set() })
      useMemberStore.getState().setUserStatus('u1', 'idle')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(true)

      useMemberStore.setState({ onlineUserIds: new Set() })
      useMemberStore.getState().setUserStatus('u1', 'dnd')
      expect(useMemberStore.getState().onlineUserIds.has('u1')).toBe(true)
    })

    it('updates member.user.status', () => {
      useMemberStore.setState({ members: [makeMember()] })
      useMemberStore.getState().setUserStatus('u1', 'dnd')
      expect(useMemberStore.getState().members[0].user.status).toBe('dnd')
    })

    it('preserves online membership and unchanged member objects for a status-only change', () => {
      const member = makeMember()
      const other = makeMember({ userId: 'u2' })
      const onlineUserIds = new Set(['u1', 'u2'])
      useMemberStore.setState({ members: [member, other], onlineUserIds })

      useMemberStore.getState().setUserStatus('u1', 'dnd')

      expect(useMemberStore.getState().onlineUserIds).toBe(onlineUserIds)
      expect(useMemberStore.getState().members[0]).not.toBe(member)
      expect(useMemberStore.getState().members[1]).toBe(other)
    })

    it('preserves the member list when presence changes outside the loaded server', () => {
      const members = [makeMember()]
      useMemberStore.setState({ members })
      useMemberStore.getState().setUserStatus('friend-on-another-server', 'idle')

      expect(useMemberStore.getState().members).toBe(members)
      expect(useMemberStore.getState().resolveStatus('friend-on-another-server')).toBe('idle')
    })

    it('does not notify subscribers when an identical status is received again', () => {
      useMemberStore.setState({ members: [makeMember()] })
      useMemberStore.getState().setUserStatus('u1', 'idle')
      const onChange = jest.fn()
      const unsubscribe = useMemberStore.subscribe(onChange)

      useMemberStore.getState().setUserStatus('u1', 'idle')

      expect(onChange).not.toHaveBeenCalled()
      unsubscribe()
    })
  })
})
