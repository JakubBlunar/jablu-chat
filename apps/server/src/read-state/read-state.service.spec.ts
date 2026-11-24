import { Test, TestingModule } from '@nestjs/testing'
import { ReadStateService } from './read-state.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { InAppNotificationsService } from '../in-app-notifications/in-app-notifications.service'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'

describe('ReadStateService', () => {
  let service: ReadStateService
  let prisma: MockPrismaService
  let roles: { getAllChannelPermissions: jest.Mock; getVisibleChannelIdsForServers: jest.Mock }
  let inApp: {
    markChannelRead: jest.Mock
    markServerChannelsRead: jest.Mock
    markDmRead: jest.Mock
  }

  const userId = 'user-1'
  const serverId = 'server-1'

  beforeEach(async () => {
    prisma = createMockPrismaService()
    roles = {
      getAllChannelPermissions: jest.fn().mockResolvedValue({}),
      getVisibleChannelIdsForServers: jest.fn().mockResolvedValue(new Map()),
    }
    inApp = {
      markChannelRead: jest.fn().mockResolvedValue(undefined),
      markServerChannelsRead: jest.fn().mockResolvedValue(undefined),
      markDmRead: jest.fn().mockResolvedValue(undefined),
    }

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReadStateService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: roles },
        { provide: InAppNotificationsService, useValue: inApp },
      ],
    }).compile()

    service = module.get(ReadStateService)
  })

  describe('getAllForUser', () => {
    const channelCandidates = [{ id: 'ch-1', serverId }, { id: 'hidden', serverId }]
    beforeEach(() => {
      prisma.channel.findMany.mockResolvedValue(channelCandidates)
      roles.getVisibleChannelIdsForServers.mockResolvedValue(new Map([[serverId, ['ch-1']]]))
    })

    it('scopes the bounded channel scan to visible IDs and preserves manual DM markers', async () => {
      const at = new Date('2026-10-17T10:00:00Z')
      prisma.$queryRaw.mockImplementation(async (sql, ...args) => {
        if (sql.join('?').includes('FROM channels c')) {
          expect(args.at(-1)).toEqual(['ch-1'])
          return [{
            channel_id: 'ch-1', server_id: serverId, last_read_at: at, mention_count: 1,
            unread_count: 100n, first_unread_message_id: 'first'
          }]
        }
        return [{
          conversation_id: 'dm', marked_unread: true, last_read_at: at, mention_count: 0,
          unread_count: 0n, first_unread_message_id: null
        }]
      })
      const { channels, dms } = await service.getAllForUser(userId)
      expect(roles.getVisibleChannelIdsForServers).toHaveBeenCalledWith(userId, [serverId], channelCandidates)
      expect(channels).toEqual([{ channelId: 'ch-1', serverId, lastReadAt: at.toISOString(),
        mentionCount: 1, unreadCount: 100, firstUnreadMessageId: 'first' }])
      expect(dms).toEqual([{ conversationId: 'dm', lastReadAt: at.toISOString(),
        mentionCount: 0, unreadCount: 1, firstUnreadMessageId: null }])
    })

    it('skips channel history when no channels are visible', async () => {
      roles.getVisibleChannelIdsForServers.mockResolvedValue(new Map([[serverId, []]]))
      expect(await service.getAllForUser(userId)).toEqual({ channels: [], dms: [] })
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
      expect(prisma.$queryRaw.mock.calls[0][0].join('?')).toContain('FROM direct_conversation_members')
    })

    it('surfaces permission query failures instead of silently returning incomplete badges', async () => {
      roles.getVisibleChannelIdsForServers.mockRejectedValue(new Error('Database unavailable'))
      await expect(service.getAllForUser(userId)).rejects.toThrow('Database unavailable')
    })
  })

  describe('ackChannel', () => {
    it('scopes an acknowledgement to the requested channel', async () => {
      prisma.channelReadState.upsert.mockResolvedValue(undefined)
      await service.ackChannel(userId, 'ch-1')

      expect(prisma.channelReadState.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_channelId: { userId, channelId: 'ch-1' } },
        }),
      )
    })

    it('leaves unopened threads unread when acknowledging the root timeline', async () => {
      prisma.channelReadState.upsert.mockResolvedValue(undefined)
      await service.ackChannel(userId, 'ch-1')

      expect(prisma.channelReadState.upsert).toHaveBeenCalledTimes(1)
      const threadWrites = prisma.$executeRaw.mock.calls.filter(([sql]) =>
        sql.join(' ').includes('inbox_thread_read_states')
      )
      expect(threadWrites.every(([sql]) => sql.join(' ').includes('DO NOTHING'))).toBe(true)
    })
  })

  describe('ackDm', () => {
    it('upserts DM read state', async () => {
      prisma.dmReadState.upsert.mockResolvedValue(undefined)
      await service.ackDm(userId, 'conv-1')

      expect(prisma.dmReadState.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_conversationId: { userId, conversationId: 'conv-1' } },
        }),
      )
    })
  })

  describe('ackServer', () => {
    it('acks all visible channels for the server', async () => {
      const VIEW = 4096n // Permission.VIEW_CHANNEL
      roles.getAllChannelPermissions.mockResolvedValue({
        'ch-1': VIEW,
        'ch-2': VIEW,
        'ch-3': 0n,
      })
      prisma.$executeRaw.mockResolvedValue(1)

      await service.ackServer(userId, serverId)

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2)
      expect(prisma.$executeRaw.mock.calls[1][0].join('?')).toContain('INSERT INTO inbox_thread_read_states')
      expect(prisma.$executeRaw.mock.calls[1]).toContainEqual(['ch-1', 'ch-2'])
      expect(prisma.channelReadState.upsert).not.toHaveBeenCalled()
    })

    it('does nothing when no visible channels', async () => {
      roles.getAllChannelPermissions.mockResolvedValue({ 'ch-1': 0n })
      await service.ackServer(userId, serverId)
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
    })
  })

  describe('incrementMention', () => {
    it('increments all distinct recipients with one atomic statement', async () => {
      await service.incrementMention('ch-1', ['u1', 'u2', 'u1', 'u3'])
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1)
      expect(prisma.$executeRaw.mock.calls[0]).toContainEqual(['u1', 'u2', 'u3'])
      expect(prisma.$executeRaw.mock.calls[0][0].join('?')).toContain(
        'mention_count = channel_read_states.mention_count + 1'
      )
      expect(prisma.channelReadState.upsert).not.toHaveBeenCalled()
    })

    it('does nothing for empty array', async () => {
      await service.incrementMention('ch-1', [])
      expect(prisma.$executeRaw).not.toHaveBeenCalled()
    })
  })

  describe('incrementDmMention', () => {
    it('increments all recipients with one atomic statement', async () => {
      await service.incrementDmMention('conv-1', ['u1', 'u2'])
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1)
      expect(prisma.$executeRaw.mock.calls[0][0].join('?')).toContain(
        'mention_count = dm_read_states.mention_count + 1'
      )
    })
  })

  describe('resolveMentions', () => {
    const members = [
      {
        userId: 'u-alice',
        user: { id: 'u-alice', username: 'alice', displayName: 'Alice Smith' },
        roles: [
          { role: { id: 'r-mem', permissions: 0n, name: 'Member', isDefault: true } }
        ]
      },
      {
        userId: 'u-bob',
        user: { id: 'u-bob', username: 'bob', displayName: null },
        roles: [
          { role: { id: 'r-mem', permissions: 0n, name: 'Member', isDefault: true } },
          { role: { id: 'r-mod', permissions: 0n, name: 'Moderators', isDefault: false } }
        ]
      },
      {
        userId: 'u-admin',
        user: { id: 'u-admin', username: 'admin', displayName: null },
        roles: [{ role: { id: 'r-adm', permissions: 1n << 11n, name: 'Admin', isDefault: false } }] // ADMINISTRATOR
      },
      {
        userId: 'u-plain',
        user: { id: 'u-plain', username: 'plain', displayName: null },
        roles: [{ role: { id: 'r-mem2', permissions: 0n, name: 'Member', isDefault: true } }]
      }
    ]

    beforeEach(() => {
      prisma.serverMember.findUnique.mockImplementation(async args => members.find(m => m.userId === args.where.userId_serverId.userId) ?? null)
      prisma.$queryRaw.mockResolvedValue(members.map(m => ({ userId: m.userId, username: m.user.username, displayName: m.user.displayName, serverName: null })))
      prisma.role.findMany.mockImplementation(async args => members.flatMap(m => m.roles.map(r => r.role))
        .filter(r => !r.isDefault && args.where.OR.some((condition: { name: { equals: string } }) => condition.name.equals === r.name.toLowerCase())))
      prisma.serverMember.findMany.mockImplementation(async args => {
        const roleIds = args.where.roles?.some.roleId.in as string[] | undefined
        return roleIds ? members.filter(m => m.roles.some(r => roleIds.includes(r.role.id))) : members
      })
    })

    it('resolves @username mentions', async () => {
      const result = await service.resolveMentions('hey @alice', serverId, 'u-bob')
      expect(result.userIds).toEqual(['u-alice'])
      expect(result.everyone).toBe(false)
      expect(result.here).toBe(false)
      expect(prisma.serverMember.findMany).not.toHaveBeenCalled()
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })

    it('resolves a server nickname to the account and does not notify a namesake of a canonical handle', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { userId: 'reno-user', username: 'jt', displayName: 'Global', serverName: 'Reno' },
        { userId: 'namesake', username: 'other', displayName: 'jt', serverName: null }
      ])
      expect((await service.resolveMentions('@Reno', serverId, 'sender', [], 0n)).userIds).toEqual(['reno-user'])
      expect((await service.resolveMentions('@jt', serverId, 'sender', [], 0n)).userIds).toEqual(['reno-user'])
    })

    it('does not turn ambiguous nicknames into multiple notifications or role mentions', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { userId: 'a', username: 'alpha', displayName: null, serverName: 'Reno' },
        { userId: 'b', username: 'bravo', displayName: null, serverName: 'Reno' }
      ])
      expect((await service.resolveMentions('@Reno', serverId, 'sender', [], 1n << 7n)).userIds).toEqual([])
      expect(prisma.role.findMany).not.toHaveBeenCalled()
    })

    it('does not redirect a sender account mention to someone using their name', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { userId: 'sender', username: 'reno', displayName: null, serverName: null },
        { userId: 'other', username: 'jt', displayName: null, serverName: 'Reno' }
      ])
      expect((await service.resolveMentions('@reno', serverId, 'sender', [], 0n)).userIds).toEqual([])
    })

    it('reuses assigned-role mention permissions from an authorized send attempt', async () => {
      const result = await service.resolveMentions('hey @alice', serverId, 'u-bob', [], 0n)
      expect(result.userIds).toEqual(['u-alice'])
      expect(prisma.serverMember.findUnique).not.toHaveBeenCalled()
      expect(prisma.serverMember.findMany).not.toHaveBeenCalled()
    })

    it('resolves server names and still accepts global names and usernames', async () => {
      prisma.$queryRaw.mockResolvedValue(members.map(m => ({ userId: m.userId, username: m.user.username,
        displayName: m.user.displayName, serverName: m.userId === 'u-alice' ? 'Server Alice' : null })))
      for (const content of ['@"Server Alice"', '@"Alice Smith"', '@alice']) {
        expect((await service.resolveMentions(content, serverId, 'u-bob')).userIds).toEqual(['u-alice'])
      }
    })

    it('resolves case-insensitively', async () => {
      const result = await service.resolveMentions('hey @ALICE', serverId, 'u-bob')
      expect(result.userIds).toEqual(['u-alice'])
    })

    it('resolves @displayName', async () => {
      const result = await service.resolveMentions('hey @"Alice Smith"', serverId, 'u-bob')
      expect(result.userIds).toEqual(['u-alice'])
    })

    it('excludes the sender', async () => {
      const result = await service.resolveMentions('hey @alice', serverId, 'u-alice')
      expect(result.userIds).toEqual([])
    })

    it('returns empty when no mentions found', async () => {
      const result = await service.resolveMentions('no mentions here', serverId, 'u-bob')
      expect(result.userIds).toEqual([])
    })

    it('@everyone resolves for admin users', async () => {
      const result = await service.resolveMentions('hey @everyone', serverId, 'u-admin')
      expect(result.everyone).toBe(true)
      expect(result.userIds).toContain('u-alice')
      expect(result.userIds).toContain('u-bob')
      expect(result.userIds).toContain('u-plain')
      expect(result.userIds).not.toContain('u-admin')
    })

    it('@everyone does NOT resolve for non-admin users', async () => {
      const result = await service.resolveMentions('hey @everyone', serverId, 'u-bob')
      expect(result.everyone).toBe(false)
      expect(result.userIds).toEqual([])
    })

    it('reads presence only for an authorized @here that needs online recipients', async () => {
      const online = jest.fn(() => ['u-alice'])
      for (const content of ['plain', '@alice', '@everyone', '@everyone @here']) {
        await service.resolveMentions(content, serverId, 'u-admin', online)
      }
      await service.resolveMentions('@here', serverId, 'u-bob', online)
      expect(online).not.toHaveBeenCalled()
      const result = await service.resolveMentions('@HERE', serverId, 'u-admin', online)
      expect(online).toHaveBeenCalledTimes(1)
      expect(result.userIds).toEqual(['u-alice'])
    })

    it('@here resolves for privileged users when online IDs provided', async () => {
      const result = await service.resolveMentions(
        'hey @here',
        serverId,
        'u-admin',
        ['u-alice'],
      )
      expect(result.here).toBe(true)
      expect(result.userIds).toEqual(['u-alice'])
    })

    it('@here does NOT resolve for non-privileged users', async () => {
      const result = await service.resolveMentions('hey @here', serverId, 'u-bob', ['u-alice'])
      expect(result.here).toBe(false)
      expect(result.userIds).toEqual([])
    })

    it('@role resolves members with that role for privileged senders', async () => {
      const result = await service.resolveMentions('ping @Moderators', serverId, 'u-admin')
      expect(result.everyone).toBe(false)
      expect(result.userIds).toContain('u-bob')
      expect(result.userIds).not.toContain('u-admin')
      expect(result.userIds).not.toContain('u-alice')
    })

    it('@role does not resolve for members without mention-everyone permission', async () => {
      const result = await service.resolveMentions('ping @Moderators', serverId, 'u-plain')
      expect(result.userIds).toEqual([])
    })

    it('quoted @"Role Name" resolves as role when no display name match', async () => {
      const result = await service.resolveMentions('hi @"Moderators"', serverId, 'u-admin')
      expect(result.userIds).toContain('u-bob')
    })

    it('user display name wins over same-shaped role in quoted mentions', async () => {
      const result = await service.resolveMentions('hey @"Alice Smith"', serverId, 'u-bob')
      expect(result.userIds).toEqual(['u-alice'])
    })
  })
})
