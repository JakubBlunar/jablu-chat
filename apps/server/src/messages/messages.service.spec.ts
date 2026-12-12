import { Test, TestingModule } from '@nestjs/testing'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { MessagesService } from './messages.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { XpService } from '../xp/xp.service'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'

describe('MessagesService', () => {
  let service: MessagesService
  let prisma: MockPrismaService
  let roles: { requirePermission: jest.Mock; requireChannelPermission: jest.Mock }

  const userId = 'user-1'
  const channelId = 'channel-1'
  const serverId = 'server-1'

  const textChannel = { id: channelId, serverId, type: 'text' }
  const membership = { userId, serverId }

  function makeMessage(overrides: Record<string, unknown> = {}) {
    return {
      id: 'msg-1',
      channelId,
      authorId: userId,
      content: 'Hello world',
      deleted: false,
      pinned: false,
      editedAt: null,
      createdAt: new Date('2024-06-01'),
      threadParentId: null,
      replyToId: null,
      directConversationId: null,
      webhookId: null,
      webhookName: null,
      webhookAvatarUrl: null,
      author: { id: userId, username: 'testuser', displayName: 'Test', avatarUrl: null },
      attachments: [],
      reactions: [],
      replyTo: null,
      linkPreviews: [],
      webhook: null,
      poll: null,
      _count: { threadMessages: 0 },
      threadMessages: [],
      channel: { serverId },
      ...overrides
    }
  }

  beforeEach(async () => {
    prisma = createMockPrismaService()
    roles = {
      requirePermission: jest.fn().mockResolvedValue(0n),
      requireChannelPermission: jest.fn().mockResolvedValue(0n)
    }

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MessagesService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: roles },
        { provide: XpService, useValue: { tryAwardForMessage: jest.fn().mockResolvedValue(null) } }
      ]
    }).compile()

    service = module.get(MessagesService)
  })

  function mockChannelAndMembership() {
    prisma.channel.findUnique.mockResolvedValue(textChannel)
    prisma.serverMember.findUnique.mockResolvedValue(membership)
  }

  describe('getMessages', () => {
    beforeEach(() => mockChannelAndMembership())

    it('returns messages with pagination info', async () => {
      const msgs = Array.from({ length: 3 }, (_, i) => makeMessage({ id: `msg-${i}` }))
      prisma.message.findMany.mockResolvedValue(msgs)

      const result = await service.getMessages(channelId, userId)
      expect(result.messages).toHaveLength(3)
      expect(result.hasMore).toBe(false)
    })

    it('sets hasMore when there are more messages', async () => {
      const msgs = Array.from({ length: 51 }, (_, i) => makeMessage({ id: `msg-${i}` }))
      prisma.message.findMany.mockResolvedValue(msgs)

      const result = await service.getMessages(channelId, userId, undefined, 50)
      expect(result.messages).toHaveLength(50)
      expect(result.hasMore).toBe(true)
    })

    it('uses cursor for pagination when provided', async () => {
      const cursorMsg = makeMessage({ id: 'cursor', createdAt: new Date('2024-06-01') })
      prisma.message.findFirst.mockResolvedValue(cursorMsg)
      prisma.message.findMany.mockResolvedValue([makeMessage({ id: 'older' })])

      const result = await service.getMessages(channelId, userId, 'cursor')
      expect(prisma.message.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'cursor' }) })
      )
      expect(result.messages).toHaveLength(1)
    })

    it('throws BadRequestException for invalid cursor', async () => {
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(service.getMessages(channelId, userId, 'invalid-cursor')).rejects.toThrow(BadRequestException)
    })

    it('clamps limit between 1 and 100', async () => {
      prisma.message.findMany.mockResolvedValue([])

      await service.getMessages(channelId, userId, undefined, 200)
      const call = prisma.message.findMany.mock.calls[0][0]
      expect(call.take).toBe(101) // 100 + 1 for hasMore check
    })

    it('throws NotFoundException when channel not found', async () => {
      prisma.channel.findUnique.mockResolvedValue(null)

      await expect(service.getMessages('bad-channel', userId)).rejects.toThrow(NotFoundException)
    })

    it('throws ForbiddenException for voice channels', async () => {
      prisma.channel.findUnique.mockResolvedValue({ ...textChannel, type: 'voice' })

      await expect(service.getMessages(channelId, userId)).rejects.toThrow(ForbiddenException)
    })

    it('accepts forum channels', async () => {
      prisma.channel.findUnique.mockResolvedValue({ ...textChannel, type: 'forum' })
      prisma.serverMember.findUnique.mockResolvedValue(membership)
      prisma.message.findMany.mockResolvedValue([])

      const result = await service.getMessages(channelId, userId)
      expect(result.messages).toEqual([])
    })

    it('throws ForbiddenException when not a member', async () => {
      prisma.channel.findUnique.mockResolvedValue(textChannel)
      prisma.serverMember.findUnique.mockResolvedValue(null)

      await expect(service.getMessages(channelId, userId)).rejects.toThrow(ForbiddenException)
    })
  })

  describe('createMessage', () => {
    beforeEach(() => mockChannelAndMembership())

    it('acknowledges a retried client ID without creating or awarding XP again', async () => {
      const existing = makeMessage({ id: 'client-id' })
      prisma.message.findUnique.mockResolvedValue(existing)
      const result = await service.createMessage(
        channelId,
        userId,
        'Hello world',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'client-id'
      )
      expect(result.id).toBe('client-id')
      expect(result.replayed).toBe(true)
      expect(prisma.$transaction).not.toHaveBeenCalled()
    })

    it('creates a text message', async () => {
      const created = makeMessage()
      prisma.$transaction.mockImplementation(async (fn: any) => {
        return fn({
          attachment: { findMany: jest.fn() },
          message: { create: jest.fn().mockResolvedValue(created) }
        })
      })
      prisma.message.count.mockResolvedValue(0)

      const result = await service.createMessage(channelId, userId, 'Hello world')
      expect(result).toBeDefined()
      expect(result.content).toBe('Hello world')
    })

    it('does not load reactions, polls, or thread replies for a new plain message', async () => {
      const create = jest.fn().mockResolvedValue(makeMessage())
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          attachment: { findMany: jest.fn() },
          message: { create }
        })
      )
      await service.createMessage(channelId, userId, 'Hello world')
      const include = create.mock.calls[0][0].include
      expect(include).toEqual({
        author: { select: { id: true, username: true, displayName: true, avatarUrl: true, isBot: true } },
        channel: { select: { serverId: true } }
      })
    })

    it('loads the reply target when the message is a reply', async () => {
      prisma.message.findFirst.mockResolvedValue({ id: 'parent', channelId })
      const create = jest.fn().mockResolvedValue(makeMessage({ replyToId: 'parent' }))
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          attachment: { findMany: jest.fn() },
          message: { create }
        })
      )
      await service.createMessage(channelId, userId, 'Hello world', 'parent')
      expect(create.mock.calls[0][0].include.replyTo).toEqual({
        select: {
          id: true,
          content: true,
          author: { select: { id: true, username: true, displayName: true, avatarUrl: true, isBot: true } }
        }
      })
      expect(create.mock.calls[0][0].include).not.toHaveProperty('reactions')
    })

    it('throws BadRequestException for empty content with no attachments', async () => {
      await expect(service.createMessage(channelId, userId, '   ')).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException when content is undefined and no attachments', async () => {
      await expect(service.createMessage(channelId, userId, undefined, undefined, [])).rejects.toThrow(
        BadRequestException
      )
    })

    it('validates replyToId exists', async () => {
      prisma.message.findFirst.mockResolvedValue(null) // replyTo not found

      await expect(service.createMessage(channelId, userId, 'reply', 'nonexistent')).rejects.toThrow(
        BadRequestException
      )
    })

    it('validates threadParentId exists', async () => {
      prisma.message.findFirst.mockResolvedValueOnce(null) // no replyTo check (replyToId is undefined)

      // threadParentId check
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(
        service.createMessage(channelId, userId, 'thread reply', undefined, undefined, 'bad-parent')
      ).rejects.toThrow(BadRequestException)
    })

    it('allows message with only attachments (no content)', async () => {
      const created = makeMessage({ content: null })
      prisma.$transaction.mockImplementation(async (fn: any) => {
        return fn({
          attachment: { findMany: jest.fn().mockResolvedValue([{ id: 'att-1' }]) },
          message: { create: jest.fn().mockResolvedValue(created) }
        })
      })
      prisma.message.count.mockResolvedValue(0)

      const result = await service.createMessage(channelId, userId, undefined, undefined, ['att-1'])
      expect(result).toBeDefined()
    })

    it('throws when attachment IDs do not match', async () => {
      prisma.$transaction.mockImplementation(async (fn: any) => {
        return fn({
          attachment: { findMany: jest.fn().mockResolvedValue([]) },
          message: { create: jest.fn() }
        })
      })

      await expect(service.createMessage(channelId, userId, undefined, undefined, ['att-1'])).rejects.toThrow(
        BadRequestException
      )
    })
  })

  describe('operation-scoped send authorization', () => {
    beforeEach(() => {
      mockChannelAndMembership()
      prisma.serverMember.findUnique.mockResolvedValue({ ...membership, mutedUntil: null, roles: [] })
      prisma.message.findUnique.mockResolvedValue(makeMessage({ id: 'client-id' }))
    })

    it('reuses a verified context once and binds it to its channel and actor', async () => {
      await service.withSendAuthorization(channelId, userId, async operation => {
        await expect(service.createMessage('other-channel', userId, 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', operation)).rejects.toThrow(ForbiddenException)
        await expect(service.createMessage(channelId, 'other-user', 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', operation)).rejects.toThrow(ForbiddenException)
        expect((await service.createMessage(channelId, userId, 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', operation)).replayed).toBe(true)
        await expect(service.createMessage(channelId, userId, 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', operation)).rejects.toThrow(ForbiddenException)
      })
      expect(prisma.channel.findUnique).toHaveBeenCalledTimes(1)
      expect(roles.requireChannelPermission).toHaveBeenCalledTimes(1)
      expect(roles.requireChannelPermission).toHaveBeenCalledWith(serverId, channelId, userId, expect.any(BigInt))
    })

    it('rejects forged or expired contexts without bypassing service authorization', async () => {
      let captured!: Parameters<typeof service.createMessage>[9]
      await service.withSendAuthorization(channelId, userId, async operation => { captured = operation })
      await expect(service.createMessage(channelId, userId, 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', captured)).rejects.toThrow(ForbiddenException)
      const forged = { ...captured! }
      await expect(service.createMessage(channelId, userId, 'text', undefined, undefined, undefined, undefined, undefined, 'client-id', forged)).rejects.toThrow(ForbiddenException)
    })

    it('rejects a timeout before moderation or persistence', async () => {
      prisma.serverMember.findUnique.mockResolvedValue({ ...membership, mutedUntil: new Date(Date.now() + 60000), roles: [] })
      const callback = jest.fn()
      await expect(service.withSendAuthorization(channelId, userId, callback)).rejects.toThrow('timed out')
      expect(callback).not.toHaveBeenCalled()
    })
  })

  describe('editMessage', () => {
    beforeEach(() => mockChannelAndMembership())

    it('edits own message', async () => {
      const msg = makeMessage()
      prisma.message.findFirst.mockResolvedValue(msg)
      const updated = makeMessage({ content: 'Updated', editedAt: new Date() })
      prisma.message.update.mockResolvedValue(updated)

      const result = await service.editMessage('msg-1', userId, 'Updated')
      expect(result.content).toBe('Updated')
    })

    it("throws ForbiddenException when editing someone else's message", async () => {
      const msg = makeMessage({ authorId: 'other-user' })
      prisma.message.findFirst.mockResolvedValue(msg)

      await expect(service.editMessage('msg-1', userId, 'hack')).rejects.toThrow(ForbiddenException)
    })

    it('throws ForbiddenException when editing a deleted message', async () => {
      const msg = makeMessage({ deleted: true })
      prisma.message.findFirst.mockResolvedValue(msg)

      await expect(service.editMessage('msg-1', userId, 'revive')).rejects.toThrow(ForbiddenException)
    })

    it('throws NotFoundException when message not found', async () => {
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(service.editMessage('missing', userId, 'content')).rejects.toThrow(NotFoundException)
    })
  })

  describe('deleteMessage', () => {
    beforeEach(() => mockChannelAndMembership())

    it('allows author to delete own message', async () => {
      const msg = makeMessage({ channel: { serverId } })
      prisma.message.findFirst.mockResolvedValue(msg)
      prisma.message.update.mockResolvedValue({})

      const result = await service.deleteMessage('msg-1', userId)
      expect(result).toEqual({ id: 'msg-1', deleted: true })
    })

    it("allows moderator (MANAGE_MESSAGES) to delete others' messages", async () => {
      const msg = makeMessage({ authorId: 'other-user', channel: { serverId } })
      prisma.message.findFirst.mockResolvedValue(msg)
      prisma.message.update.mockResolvedValue({})

      const result = await service.deleteMessage('msg-1', userId)
      expect(roles.requirePermission).toHaveBeenCalled()
      expect(result.deleted).toBe(true)
    })

    it('throws ForbiddenException for non-author without MANAGE_MESSAGES', async () => {
      const msg = makeMessage({ authorId: 'other-user', channel: { serverId } })
      prisma.message.findFirst.mockResolvedValue(msg)
      roles.requirePermission.mockRejectedValue(new ForbiddenException())

      await expect(service.deleteMessage('msg-1', userId)).rejects.toThrow(ForbiddenException)
    })

    it('returns early for already-deleted messages', async () => {
      const msg = makeMessage({ deleted: true, channel: { serverId } })
      prisma.message.findFirst.mockResolvedValue(msg)

      const result = await service.deleteMessage('msg-1', userId)
      expect(result).toEqual({ id: 'msg-1', deleted: true })
      expect(prisma.message.update).not.toHaveBeenCalled()
    })

    it('throws NotFoundException when message not found', async () => {
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(service.deleteMessage('missing', userId)).rejects.toThrow(NotFoundException)
    })
  })

  describe('pinMessage / unpinMessage', () => {
    beforeEach(() => mockChannelAndMembership())

    it('pins a message', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage())
      const pinned = makeMessage({ pinned: true })
      prisma.message.update.mockResolvedValue(pinned)

      const result = await service.pinMessage('msg-1', userId, channelId)
      expect(result.pinned).toBe(true)
      expect(roles.requirePermission).toHaveBeenCalled()
    })

    it('throws BadRequestException when pinning a deleted message', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ deleted: true }))

      await expect(service.pinMessage('msg-1', userId, channelId)).rejects.toThrow(BadRequestException)
    })

    it('unpins a message', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ pinned: true }))
      const unpinned = makeMessage({ pinned: false })
      prisma.message.update.mockResolvedValue(unpinned)

      const result = await service.unpinMessage('msg-1', userId, channelId)
      expect(result.pinned).toBe(false)
    })

    it('throws NotFoundException when message not found', async () => {
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(service.pinMessage('missing', userId, channelId)).rejects.toThrow(NotFoundException)
    })
  })

  describe('toggleReaction', () => {
    const reactionChannel = { id: channelId, serverId, type: 'text', isArchived: false }

    beforeEach(() => mockChannelAndMembership())

    it('adds a reaction with one message read, one permission decision, and one write', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ channel: reactionChannel }))
      prisma.$queryRaw.mockResolvedValue([{ removed: false }])

      const result = await service.toggleReaction('msg-1', userId, '👍')
      expect(result.action).toBe('added')
      expect(result.emoji).toBe('👍')
      expect(prisma.message.findFirst).toHaveBeenCalledTimes(1)
      expect(prisma.message.findUnique).not.toHaveBeenCalled()
      expect(prisma.channel.findUnique).not.toHaveBeenCalled()
      expect(roles.requireChannelPermission).toHaveBeenCalledTimes(1)
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
      expect(prisma.reaction.findUnique).not.toHaveBeenCalled()
      expect(prisma.reaction.create).not.toHaveBeenCalled()
    })

    it('removes a reaction when it already exists', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ channel: reactionChannel }))
      prisma.$queryRaw.mockResolvedValue([{ removed: true }])

      const result = await service.toggleReaction('msg-1', userId, '👍')
      expect(result.action).toBe('removed')
      expect(prisma.reaction.delete).not.toHaveBeenCalled()
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })

    it('rejects an archived channel before the write', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({
        channel: { ...reactionChannel, isArchived: true }
      }))
      await expect(service.toggleReaction('msg-1', userId, '👍')).rejects.toThrow('This channel is archived')
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
      expect(roles.requireChannelPermission).not.toHaveBeenCalled()
    })

    it('rejects a timeout before the write', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ channel: reactionChannel }))
      prisma.serverMember.findUnique.mockResolvedValue({ mutedUntil: new Date(Date.now() + 60_000) })
      await expect(service.toggleReaction('msg-1', userId, '👍')).rejects.toThrow(
        'You do not have permission to interact in this channel'
      )
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
    })

    it('rejects a missing send permission before the write', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({ channel: reactionChannel }))
      roles.requireChannelPermission.mockRejectedValue(new ForbiddenException('Insufficient permissions'))
      await expect(service.toggleReaction('msg-1', userId, '👍')).rejects.toThrow(
        'You do not have permission to interact in this channel'
      )
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
    })

    it('rejects a DM reaction from someone who is not a member', async () => {
      prisma.message.findFirst.mockResolvedValue(makeMessage({
        channelId: null,
        channel: null,
        directConversationId: 'dm-1'
      }))
      prisma.directConversationMember.findUnique.mockResolvedValue(null)
      await expect(service.toggleReaction('msg-1', userId, '👍')).rejects.toThrow('Not a member of this conversation')
      expect(roles.requireChannelPermission).not.toHaveBeenCalled()
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
    })

    it('throws NotFoundException on deleted message', async () => {
      prisma.message.findFirst.mockResolvedValue(null)

      await expect(service.toggleReaction('missing', userId, '👍')).rejects.toThrow(NotFoundException)
      expect(prisma.$queryRaw).not.toHaveBeenCalled()
    })
  })

  describe('getPinnedMessages', () => {
    beforeEach(() => mockChannelAndMembership())

    it('returns pinned messages', async () => {
      prisma.message.findMany.mockResolvedValue([makeMessage({ id: 'pinned-1', pinned: true })])

      const result = await service.getPinnedMessages(channelId, userId)
      expect(result).toHaveLength(1)
    })
  })

  describe('getThreadMessages', () => {
    const parentId = 'parent-msg'
    const parentChannel = { channelId }

    function makeThreadMsg(id: string, createdAt: string, overrides: Record<string, unknown> = {}) {
      return makeMessage({
        id,
        threadParentId: parentId,
        createdAt: new Date(createdAt),
        ...overrides
      })
    }

    beforeEach(() => {
      prisma.message.findUnique.mockResolvedValue(parentChannel)
      mockChannelAndMembership()
    })

    it('returns latest thread messages in chronological order', async () => {
      const msgs = [
        makeThreadMsg('t-3', '2024-06-03'),
        makeThreadMsg('t-2', '2024-06-02'),
        makeThreadMsg('t-1', '2024-06-01')
      ]
      prisma.message.findMany.mockResolvedValue(msgs)

      const result = await service.getThreadMessages(parentId, userId)
      expect(result.messages).toHaveLength(3)
      expect(result.hasMore).toBe(false)
      expect(result.hasNewer).toBe(false)
    })

    it('sets hasMore when more messages exist', async () => {
      const msgs = Array.from({ length: 51 }, (_, i) =>
        makeThreadMsg(`t-${i}`, `2024-06-${String(i + 1).padStart(2, '0')}`)
      )
      prisma.message.findMany.mockResolvedValue(msgs)

      const result = await service.getThreadMessages(parentId, userId, { limit: 50 })
      expect(result.messages).toHaveLength(50)
      expect(result.hasMore).toBe(true)
    })

    it('throws NotFoundException when parent not found', async () => {
      prisma.message.findUnique.mockResolvedValue(null)

      await expect(service.getThreadMessages('missing', userId)).rejects.toThrow(NotFoundException)
    })

    describe('cursor (older messages)', () => {
      it('returns older messages before the cursor', async () => {
        const cursorMsg = makeThreadMsg('cursor', '2024-06-10')
        prisma.message.findFirst.mockResolvedValue(cursorMsg)

        const olderMsgs = [makeThreadMsg('t-2', '2024-06-09'), makeThreadMsg('t-1', '2024-06-08')]
        prisma.message.findMany.mockResolvedValue(olderMsgs)

        const result = await service.getThreadMessages(parentId, userId, { cursor: 'cursor' })
        expect(result.messages).toHaveLength(2)
        expect(result.hasMore).toBe(false)
        expect(result.hasNewer).toBe(false)
      })

      it('throws BadRequestException for invalid cursor', async () => {
        prisma.message.findFirst.mockResolvedValue(null)

        await expect(service.getThreadMessages(parentId, userId, { cursor: 'bad' })).rejects.toThrow(
          BadRequestException
        )
      })
    })

    describe('after (newer messages)', () => {
      it('returns newer messages after the cursor', async () => {
        const cursorMsg = makeThreadMsg('after-cursor', '2024-06-05')
        prisma.message.findFirst.mockResolvedValue(cursorMsg)

        const newerMsgs = [makeThreadMsg('t-6', '2024-06-06'), makeThreadMsg('t-7', '2024-06-07')]
        prisma.message.findMany.mockResolvedValue(newerMsgs)

        const result = await service.getThreadMessages(parentId, userId, { after: 'after-cursor' })
        expect(result.messages).toHaveLength(2)
        expect(result.hasNewer).toBe(false)
      })

      it('sets hasNewer when more new messages exist', async () => {
        const cursorMsg = makeThreadMsg('after-cursor', '2024-06-05')
        prisma.message.findFirst.mockResolvedValue(cursorMsg)

        const msgs = Array.from({ length: 51 }, (_, i) =>
          makeThreadMsg(`t-${i}`, `2024-07-${String(i + 1).padStart(2, '0')}`)
        )
        prisma.message.findMany.mockResolvedValue(msgs)

        const result = await service.getThreadMessages(parentId, userId, { after: 'after-cursor', limit: 50 })
        expect(result.messages).toHaveLength(50)
        expect(result.hasNewer).toBe(true)
      })

      it('throws BadRequestException for invalid after cursor', async () => {
        prisma.message.findFirst.mockResolvedValue(null)

        await expect(service.getThreadMessages(parentId, userId, { after: 'bad' })).rejects.toThrow(BadRequestException)
      })
    })

    describe('around (bidirectional)', () => {
      it('returns messages around the target', async () => {
        const anchor = makeThreadMsg('anchor', '2024-06-15')
        prisma.message.findFirst.mockResolvedValue(anchor)

        const beforeRows = [makeThreadMsg('t-14', '2024-06-14'), makeThreadMsg('t-13', '2024-06-13')]
        const afterRows = [makeThreadMsg('t-16', '2024-06-16'), makeThreadMsg('t-17', '2024-06-17')]
        prisma.message.findMany.mockResolvedValueOnce(beforeRows).mockResolvedValueOnce(afterRows)

        const result = await service.getThreadMessages(parentId, userId, { around: 'anchor' })
        expect(result.messages.length).toBeGreaterThanOrEqual(1)
        expect(result.hasMore).toBe(false)
        expect(result.hasNewer).toBe(false)
      })

      it('falls back to latest when anchor not found', async () => {
        prisma.message.findFirst.mockResolvedValue(null)
        prisma.message.findMany.mockResolvedValue([makeThreadMsg('t-1', '2024-06-01')])

        const result = await service.getThreadMessages(parentId, userId, { around: 'missing' })
        expect(result.messages).toHaveLength(1)
      })

      it('sets hasMore/hasNewer flags correctly', async () => {
        const anchor = makeThreadMsg('anchor', '2024-06-15')
        prisma.message.findFirst.mockResolvedValue(anchor)

        const beforeRows = Array.from({ length: 26 }, (_, i) =>
          makeThreadMsg(`b-${i}`, `2024-06-${String(14 - i).padStart(2, '0')}`)
        )
        const afterRows = Array.from({ length: 26 }, (_, i) =>
          makeThreadMsg(`a-${i}`, `2024-06-${String(16 + i).padStart(2, '0')}`)
        )
        prisma.message.findMany.mockResolvedValueOnce(beforeRows).mockResolvedValueOnce(afterRows)

        const result = await service.getThreadMessages(parentId, userId, { around: 'anchor' })
        expect(result.hasMore).toBe(true)
        expect(result.hasNewer).toBe(true)
      })
    })
  })

  describe('assertUserCanAccessChannel', () => {
    it('returns channel when member', async () => {
      prisma.channel.findUnique.mockResolvedValue(textChannel)
      prisma.serverMember.findUnique.mockResolvedValue(membership)

      const ch = await service.assertUserCanAccessChannel(channelId, userId)
      expect(ch.id).toBe(channelId)
    })

    it('throws NotFoundException when channel not found', async () => {
      prisma.channel.findUnique.mockResolvedValue(null)

      await expect(service.assertUserCanAccessChannel('missing', userId)).rejects.toThrow(NotFoundException)
    })

    it('throws ForbiddenException when not a member', async () => {
      prisma.channel.findUnique.mockResolvedValue(textChannel)
      prisma.serverMember.findUnique.mockResolvedValue(null)

      await expect(service.assertUserCanAccessChannel(channelId, userId)).rejects.toThrow(ForbiddenException)
    })
  })
})
