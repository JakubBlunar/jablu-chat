import { Test, TestingModule } from '@nestjs/testing'
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { Prisma } from '../prisma-client'
import { Permission } from '@chat/shared'
import { ServersService } from './servers.service'
import { PrismaService } from '../prisma/prisma.service'
import { EventBusService } from '../events/event-bus.service'
import { UploadsService } from '../uploads/uploads.service'
import { AuditLogService } from './audit-log.service'
import { RolesService } from '../roles/roles.service'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'

describe('ServersService', () => {
  let service: ServersService
  let prisma: MockPrismaService
  let events: { emit: jest.Mock }
  let uploads: { deleteFile: jest.Mock; saveAvatar: jest.Mock; saveEmoji: jest.Mock }
  let auditLog: { log: jest.Mock }
  let roles: {
    requirePermission: jest.Mock
    createDefaultRoles: jest.Mock
    getAllChannelPermissions: jest.Mock
    getActorTopPosition: jest.Mock
    getOwnerRoleId: jest.Mock
    loadMemberRolesWire: jest.Mock
  }

  const serverId = 'server-1'
  const userId = 'user-1'
  const server = { id: serverId, ownerId: userId, name: 'Test', iconUrl: null, vanityCode: null }

  beforeEach(async () => {
    prisma = createMockPrismaService()
    events = { emit: jest.fn() }
    uploads = { deleteFile: jest.fn(), saveAvatar: jest.fn(), saveEmoji: jest.fn() }
    auditLog = { log: jest.fn().mockResolvedValue(undefined) }
    roles = {
      requirePermission: jest.fn().mockResolvedValue(0n),
      createDefaultRoles: jest.fn().mockResolvedValue({ ownerRoleId: 'role-owner' }),
      getAllChannelPermissions: jest.fn().mockResolvedValue({}),
      getActorTopPosition: jest.fn().mockResolvedValue(100),
      getOwnerRoleId: jest.fn().mockResolvedValue('role-owner'),
      loadMemberRolesWire: jest.fn().mockResolvedValue([]),
    }

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServersService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventBusService, useValue: events },
        { provide: UploadsService, useValue: uploads },
        { provide: AuditLogService, useValue: auditLog },
        { provide: RolesService, useValue: roles },
      ],
    }).compile()

    service = module.get(ServersService)
  })

  it('builds Insights channel totals and names from one read and accepts missing authors', async () => {
    prisma.channel.findMany.mockResolvedValue([
      { id: 'a', name: 'general', type: 'text' }, { id: 'b', name: 'calls', type: 'voice' },
      { id: 'c', name: 'forum', type: 'forum' }
    ])
    prisma.serverMember.count.mockResolvedValue(4)
    prisma.message.count.mockResolvedValue(2)
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ channel_id: 'a', count: 2n }])
      .mockResolvedValueOnce([{ author_id: null, count: 2n }]).mockResolvedValueOnce([])
    const result = await service.getInsights(serverId, userId)
    expect(result.overview).toEqual({ totalChannels: 3, textChannels: 1, voiceChannels: 1, totalMessages: 2, totalMembers: 4 })
    expect(result.topChannels).toEqual([{ channelId: 'a', name: 'general', count: 2 }])
    expect(result.topContributors[0]).toMatchObject({ userId: null, username: 'deleted', count: 2 })
    expect(prisma.channel.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.channel.count).not.toHaveBeenCalled()
    expect(prisma.channel.groupBy).not.toHaveBeenCalled()
    expect(prisma.user.findMany).not.toHaveBeenCalled()
  })

  describe('getRosterPage', () => {
    it('bounds membership hydration and sends each role once with a stable continuation', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue({ userId, serverId })
      const rows = Array.from({ length: 501 }, (_, i) => ({ userId: `u${i}`, serverId, roles: [{ roleId: 'everyone' }], user: { username: `name${i}` } }))
      prisma.serverMember.findMany.mockResolvedValue(rows)
      prisma.role.findMany.mockResolvedValue([{ id: 'everyone', isDefault: true }, { id: 'mod', isDefault: false }])
      const page = await service.getRosterPage(serverId, userId)
      expect(page.members).toHaveLength(500)
      expect(page.nextCursor).toBe('u499')
      expect(page.roles).toHaveLength(2)
      expect(page.members[0].roleIds).toEqual(['everyone'])
      expect(page.members[0]).not.toHaveProperty('roles')
      expect(prisma.serverMember.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 501, orderBy: { userId: 'asc' } }))
    })

    it('returns one filtered page for mention search', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue({ userId, serverId })
      prisma.serverMember.findMany.mockResolvedValue([
        { userId: 'zoe', serverId, roles: [], user: { username: 'zoe' } }
      ])
      prisma.role.findMany.mockResolvedValue([])
      const page = await service.getRosterPage(serverId, userId, undefined, 'zo')
      expect(page.members).toHaveLength(1)
      expect(page.nextCursor).toBeNull()
      expect(prisma.serverMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
        take: 10,
        where: expect.objectContaining({ OR: expect.any(Array) })
      }))
    })

    it('reads one member row for a profile', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique
        .mockResolvedValueOnce({ userId, serverId })
        .mockResolvedValueOnce({ userId, serverId, roles: [], user: { username: 'alice' } })
      prisma.role.findFirst.mockResolvedValue({ id: 'everyone', isDefault: true })
      const member = await service.getMember(serverId, userId, userId)
      expect(prisma.serverMember.findMany).not.toHaveBeenCalled()
      expect(member.roles).toEqual([expect.objectContaining({ roleId: 'everyone' })])
    })

    it('checks membership on every page and rejects malformed cursors', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue(null)
      await expect(service.getRosterPage(serverId, userId)).rejects.toThrow(ForbiddenException)
      prisma.serverMember.findUnique.mockResolvedValue({ userId, serverId })
      await expect(service.getRosterPage(serverId, userId, 'bad')).rejects.toThrow(BadRequestException)
    })
  })

  describe('createServer', () => {
    it('creates a server with default channels and owner role', async () => {
      prisma.server.create.mockResolvedValue({ id: 'srv-new' })
      prisma.serverMember.create.mockResolvedValue({})
      prisma.serverMemberRole.create.mockResolvedValue({})
      prisma.server.findUnique.mockResolvedValue({ id: 'srv-new', name: 'My Server' })

      const result = await service.createServer(userId, 'My Server')

      expect(prisma.server.create).toHaveBeenCalled()
      expect(roles.createDefaultRoles).toHaveBeenCalledWith('srv-new', userId)
      expect(result).not.toBeNull()
      expect(result!.name).toBe('My Server')
    })
  })

  describe('getServer', () => {
    it('reuses loaded channels without changing the server response or visibility filtering', async () => {
      const channels = [{ id: 'visible', type: 'text' }, { id: 'hidden', type: 'text' }]
      const data = { ...server, channels, categories: [], roles: [], members: [{ userId }] }
      prisma.server.findFirst.mockResolvedValue(data)
      roles.getAllChannelPermissions.mockResolvedValue({ visible: Permission.VIEW_CHANNEL, hidden: 0n })

      const result = await service.getServer(serverId, userId)
      const { members: _members, ...withoutMembers } = data
      expect(result).toEqual({ ...withoutMembers, channels: [channels[0]] })
      expect(result).not.toHaveProperty('members')
      expect(prisma.server.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        include: expect.not.objectContaining({ members: expect.anything() })
      }))
      expect(roles.getAllChannelPermissions).toHaveBeenCalledWith(serverId, userId, channels)
      expect(prisma.channel.findMany).not.toHaveBeenCalled()
    })

    describe('updateMemberProfile', () => {
      beforeEach(() => {
        prisma.server.findUnique.mockResolvedValue(server)
        prisma.serverMember.findUnique.mockResolvedValue({ userId })
        prisma.serverMember.update.mockResolvedValue({ displayName: 'Local name', bio: 'Server bio' })
      })

      it('lets members edit themselves without management permission and emits a server-scoped update', async () => {
        const profile = await service.updateMemberProfile(serverId, userId, userId, {
          displayName: ' Local name ', bio: ' Server bio '
        })
        expect(profile).toEqual({
          displayName: 'Local name',
          bio: 'Server bio',
          note: null,
          timezone: null,
          sentence: null,
          avatarUrl: null,
          introDismissed: false
        })
        expect(roles.requirePermission).not.toHaveBeenCalled()
        expect(prisma.serverMember.update).toHaveBeenCalledWith({
          where: { userId_serverId: { userId, serverId } },
          data: { displayName: 'Local name', bio: 'Server bio' }
        })
        expect(prisma.user.update).not.toHaveBeenCalled()
        expect(events.emit).toHaveBeenCalledWith('member:updated', { serverId, userId, profile })
      })

      it('requires Manage Server and audits moderation of another member', async () => {
        await service.updateMemberProfile(serverId, userId, 'target', { displayName: 'Local name' })
        expect(roles.requirePermission).toHaveBeenCalledWith(serverId, userId, Permission.MANAGE_SERVER)
        expect(auditLog.log).toHaveBeenCalledWith(serverId, userId, 'member.profile.update', 'user', 'target', expect.any(String))
      })

      it('denies unauthorized moderation before writing or broadcasting', async () => {
        roles.requirePermission.mockRejectedValue(new ForbiddenException())
        await expect(service.updateMemberProfile(serverId, userId, 'target', { bio: null })).rejects.toThrow(ForbiddenException)
        expect(prisma.serverMember.update).not.toHaveBeenCalled()
        expect(events.emit).not.toHaveBeenCalled()
      })

      it('denies non-members even for their own profile', async () => {
        prisma.serverMember.findUnique.mockResolvedValue(null)
        await expect(service.updateMemberProfile(serverId, userId, userId, { bio: null })).rejects.toThrow(ForbiddenException)
        expect(prisma.serverMember.update).not.toHaveBeenCalled()
      })

      it('protects the owner from edits by other members', async () => {
        await expect(service.updateMemberProfile(serverId, 'moderator', userId, { bio: null })).rejects.toThrow(ForbiddenException)
        expect(prisma.serverMember.update).not.toHaveBeenCalled()
      })

      it('rejects missing targets', async () => {
        prisma.serverMember.findUnique.mockResolvedValueOnce({ userId }).mockResolvedValueOnce(null)
        await expect(service.updateMemberProfile(serverId, userId, 'missing', { bio: null })).rejects.toThrow(NotFoundException)
      })

      it('clears whitespace and null fields without changing other profile fields', async () => {
        await service.updateMemberProfile(serverId, userId, userId, { displayName: '   ', bio: null })
        expect(prisma.serverMember.update).toHaveBeenCalledWith(expect.objectContaining({
          data: { displayName: null, bio: null }
        }))
        await service.updateMemberProfile(serverId, userId, userId, { displayName: null })
        expect(prisma.serverMember.update).toHaveBeenLastCalledWith(expect.objectContaining({
          data: { displayName: null }
        }))
      })

      it('saves a note, timezone, and sentence, and lets the member dismiss the intro', async () => {
        prisma.serverMember.update.mockResolvedValue({
          displayName: 'Local name',
          bio: 'Server bio',
          note: 'I play support',
          timezone: 'Europe/Bratislava',
          sentence: 'Here for the raids.',
          avatarUrl: null,
          introDismissed: true
        })
        const profile = await service.updateMemberProfile(serverId, userId, userId, {
          note: ' I play support ',
          timezone: 'Europe/Bratislava',
          sentence: 'Here for the raids.',
          introDismissed: true
        })
        expect(prisma.serverMember.update).toHaveBeenCalledWith(expect.objectContaining({
          data: {
            note: 'I play support',
            timezone: 'Europe/Bratislava',
            sentence: 'Here for the raids.',
            introDismissed: true
          }
        }))
        expect(profile.introDismissed).toBe(true)
        expect(profile.note).toBe('I play support')
      })

      it('rejects an empty patch', async () => {
        await expect(service.updateMemberProfile(serverId, userId, userId, {})).rejects.toThrow(BadRequestException)
        expect(prisma.serverMember.update).not.toHaveBeenCalled()
      })
    })

    it('preserves not-found behavior without resolving permissions', async () => {
      prisma.server.findFirst.mockResolvedValue(null)
      await expect(service.getServer(serverId, userId)).rejects.toThrow(NotFoundException)
      expect(roles.getAllChannelPermissions).not.toHaveBeenCalled()
    })
  })

  describe('updateServer', () => {
    it('validates vanity code format', async () => {
      await expect(service.updateServer(serverId, userId, { vanityCode: 'AB' }))
        .rejects.toThrow(BadRequestException)
    })

    it('accepts valid vanity code', async () => {
      prisma.server.update.mockResolvedValue({ ...server, vanityCode: 'cool-server' })
      await service.updateServer(serverId, userId, { vanityCode: 'cool-server' })
      expect(prisma.server.update).toHaveBeenCalled()
    })

    it('returns unchanged server when no data provided', async () => {
      prisma.server.findFirst.mockResolvedValue({
        ...server,
        channels: [{ id: 'ch-1', type: 'text' }],
        categories: [],
        roles: [],
        members: [],
      })
      await service.updateServer(serverId, userId, {})
      expect(prisma.server.update).not.toHaveBeenCalled()
    })

    it('throws ConflictException on vanity code collision (P2002)', async () => {
      const error = new Prisma.PrismaClientKnownRequestError('Unique', {
        code: 'P2002',
        clientVersion: '6.0.0',
      })
      prisma.server.update.mockRejectedValue(error)

      await expect(service.updateServer(serverId, userId, { vanityCode: 'taken' }))
        .rejects.toThrow(ConflictException)
    })

    it('validates welcome channel is a text channel', async () => {
      prisma.channel.findFirst.mockResolvedValue(null)
      await expect(service.updateServer(serverId, userId, { welcomeChannelId: 'ch-voice' }))
        .rejects.toThrow(BadRequestException)
    })

    it('validates AFK channel is a voice channel', async () => {
      prisma.channel.findFirst.mockResolvedValue(null)
      await expect(service.updateServer(serverId, userId, { afkChannelId: 'ch-text' }))
        .rejects.toThrow(BadRequestException)
    })
  })

  describe('kickMember', () => {
    it('kicks a member and emits event', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue({ userId: 'target' })
      prisma.messageBookmark.deleteMany.mockResolvedValue({})
      prisma.serverMember.delete.mockResolvedValue({})

      await service.kickMember(serverId, userId, 'target')

      expect(events.emit).toHaveBeenCalledWith('member:removed', {
        serverId,
        userId: 'target',
        moderation: 'kick'
      })
    })

    it('cannot kick the server owner', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      await expect(service.kickMember(serverId, 'other-admin', userId))
        .rejects.toThrow(ForbiddenException)
    })

    it('cannot kick yourself', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      await expect(service.kickMember(serverId, userId, userId))
        .rejects.toThrow(ForbiddenException)
    })

    it('throws NotFoundException for non-member target', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue(null)
      await expect(service.kickMember(serverId, userId, 'ghost'))
        .rejects.toThrow(NotFoundException)
    })
  })

  describe('banMember', () => {
    it('bans a member with reason', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverBan.findUnique.mockResolvedValue(null)
      prisma.$transaction.mockResolvedValue(undefined)

      await service.banMember(serverId, userId, 'target', 'spamming')

      expect(events.emit).toHaveBeenCalledWith('member:removed', {
        serverId,
        userId: 'target',
        moderation: 'ban',
        reason: 'spamming'
      })
    })

    it('cannot ban the server owner', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      await expect(service.banMember(serverId, 'other', userId))
        .rejects.toThrow(ForbiddenException)
    })

    it('throws when user is already banned', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverBan.findUnique.mockResolvedValue({ id: 'ban-1' })
      await expect(service.banMember(serverId, userId, 'target'))
        .rejects.toThrow(BadRequestException)
    })
  })

  describe('unbanMember', () => {
    it('removes the ban', async () => {
      prisma.serverBan.findUnique.mockResolvedValue({ id: 'ban-1' })
      prisma.serverBan.delete.mockResolvedValue({})

      await service.unbanMember(serverId, userId, 'target')
      expect(prisma.serverBan.delete).toHaveBeenCalledWith({ where: { id: 'ban-1' } })
    })

    it('throws NotFoundException when no ban exists', async () => {
      prisma.serverBan.findUnique.mockResolvedValue(null)
      await expect(service.unbanMember(serverId, userId, 'target'))
        .rejects.toThrow(NotFoundException)
    })
  })

  describe('joinServer', () => {
    it('creates membership and emits event', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverBan.findUnique.mockResolvedValue(null)
      prisma.serverMember.findUnique.mockResolvedValue(null)
      prisma.server.findUniqueOrThrow.mockResolvedValue({ onboardingEnabled: false })
      prisma.serverMember.create.mockResolvedValue({
        userId, serverId, roles: [], onboardingCompleted: true,
      })
      prisma.role.findFirst.mockResolvedValue(null)

      await service.joinServer(serverId, userId)
      expect(events.emit).toHaveBeenCalledWith('member:joined', expect.objectContaining({ serverId }))
    })

    it('returns existing membership if already a member', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverBan.findUnique.mockResolvedValue(null)
      const existing = { userId, serverId }
      prisma.serverMember.findUnique.mockResolvedValue(existing)

      const result = await service.joinServer(serverId, userId)
      expect(result).toBe(existing)
      expect(events.emit).not.toHaveBeenCalled()
    })

    it('throws ForbiddenException when user is banned', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverBan.findUnique.mockResolvedValue({ id: 'ban-1' })
      await expect(service.joinServer(serverId, userId)).rejects.toThrow(ForbiddenException)
    })
  })

  describe('leaveServer', () => {
    it('removes membership and emits event', async () => {
      prisma.server.findUnique.mockResolvedValue({ ...server, ownerId: 'someone-else' })
      prisma.serverMember.findUnique.mockResolvedValue({ userId, serverId })
      prisma.messageBookmark.deleteMany.mockResolvedValue({})
      prisma.serverMember.delete.mockResolvedValue({})

      await service.leaveServer(serverId, userId)
      expect(events.emit).toHaveBeenCalledWith('member:removed', { serverId, userId })
    })

    it('owner cannot leave', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      prisma.serverMember.findUnique.mockResolvedValue({ userId, serverId })
      await expect(service.leaveServer(serverId, userId)).rejects.toThrow(ForbiddenException)
    })
  })

  describe('deleteServer', () => {
    it('only allows the owner to delete', async () => {
      prisma.server.findUnique.mockResolvedValue(server)
      await expect(service.deleteServer(serverId, 'not-owner')).rejects.toThrow(ForbiddenException)
    })

    it('cleans up attachments and emojis', async () => {
      prisma.server.findUnique.mockResolvedValue({ ...server, iconUrl: '/icons/test.png' })
      prisma.channel.findMany.mockResolvedValue([{ id: 'ch-1' }])
      prisma.attachment.findMany.mockResolvedValue([{ url: '/a.png', thumbnailUrl: '/t.png' }])
      prisma.customEmoji.findMany.mockResolvedValue([{ imageUrl: '/e.png' }])
      prisma.server.delete.mockResolvedValue({})

      await service.deleteServer(serverId, userId)

      expect(uploads.deleteFile).toHaveBeenCalledWith('/icons/test.png')
      expect(uploads.deleteFile).toHaveBeenCalledWith('/a.png')
      expect(uploads.deleteFile).toHaveBeenCalledWith('/t.png')
      expect(uploads.deleteFile).toHaveBeenCalledWith('/e.png')
    })
  })

  describe('timeoutMember', () => {
    it('sets mutedUntil and emits event', async () => {
      prisma.server.findUnique.mockResolvedValue({ ...server, ownerId: 'someone-else' })
      prisma.serverMember.findUnique.mockResolvedValue({ userId: 'target', serverId })
      prisma.serverMember.update.mockResolvedValue({})

      const result = await service.timeoutMember(serverId, userId, 'target', 600)

      expect(result.mutedUntil).toBeDefined()
      expect(events.emit).toHaveBeenCalledWith('member:updated', expect.objectContaining({ serverId, userId: 'target' }))
    })
  })

  describe('uploadEmoji', () => {
    const file = { buffer: Buffer.from('img'), mimetype: 'image/png' } as any

    it('validates emoji name length', async () => {
      await expect(service.uploadEmoji(serverId, userId, file, 'a'))
        .rejects.toThrow(BadRequestException)
    })

    it('rejects duplicate emoji name', async () => {
      prisma.customEmoji.findUnique.mockResolvedValue({ id: 'existing' })
      await expect(service.uploadEmoji(serverId, userId, file, 'wave'))
        .rejects.toThrow(BadRequestException)
    })

    it('enforces 50-emoji limit', async () => {
      prisma.customEmoji.findUnique.mockResolvedValue(null)
      prisma.customEmoji.count.mockResolvedValue(50)
      await expect(service.uploadEmoji(serverId, userId, file, 'wave'))
        .rejects.toThrow(BadRequestException)
    })

    it('creates emoji and emits event', async () => {
      prisma.customEmoji.findUnique.mockResolvedValue(null)
      prisma.customEmoji.count.mockResolvedValue(10)
      uploads.saveEmoji.mockResolvedValue('/emojis/wave.png')
      prisma.customEmoji.create.mockResolvedValue({ id: 'e-1', name: 'wave', imageUrl: '/emojis/wave.png' })

      const result = await service.uploadEmoji(serverId, userId, file, 'wave')
      expect(result.name).toBe('wave')
      expect(events.emit).toHaveBeenCalledWith('server:updated', { serverId })
    })
  })
})
