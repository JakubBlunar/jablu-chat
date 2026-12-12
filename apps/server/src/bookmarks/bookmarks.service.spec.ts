import { Test, TestingModule } from '@nestjs/testing'
import { ConflictException, NotFoundException } from '@nestjs/common'
import { Permission } from '@chat/shared'
import { BookmarksService } from './bookmarks.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { Prisma } from '../prisma-client'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'

describe('BookmarksService', () => {
  let service: BookmarksService
  let prisma: MockPrismaService
  let permissions: jest.Mock

  const userId = 'user-1'
  const messageId = 'msg-1'

  beforeEach(async () => {
    prisma = createMockPrismaService()
    permissions = jest.fn().mockResolvedValue(new Map())

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookmarksService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: { requireMembership: jest.fn().mockResolvedValue({}), getChannelPermissions: jest.fn().mockResolvedValue(0n), getChannelPermissionsForChannels: permissions } },
      ],
    }).compile()

    service = module.get(BookmarksService)
  })

  describe('toggle', () => {
    it('removes an existing bookmark', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue({ id: 'bk-1' })
      prisma.messageBookmark.delete.mockResolvedValue({})

      const result = await service.toggle(userId, messageId)
      expect(result).toEqual({ action: 'removed', messageId })
    })

    it('adds a new bookmark', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue(null)
      prisma.message.findUnique.mockResolvedValue({ id: messageId })
      prisma.messageBookmark.create.mockResolvedValue({ id: 'bk-new' })

      const result = await service.toggle(userId, messageId, 'my note')
      expect(result).toEqual({ action: 'added', messageId, bookmarkId: 'bk-new' })
      expect(prisma.messageBookmark.create).toHaveBeenCalledWith({
        data: { userId, messageId, note: 'my note' },
      })
    })

    it('throws NotFoundException when message does not exist', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue(null)
      prisma.message.findUnique.mockResolvedValue(null)

      await expect(service.toggle(userId, messageId)).rejects.toThrow(NotFoundException)
    })

    it('throws ConflictException on race condition (P2002)', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue(null)
      prisma.message.findUnique.mockResolvedValue({ id: messageId })

      prisma.messageBookmark.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: '7.10.0' }),
      )

      await expect(service.toggle(userId, messageId)).rejects.toThrow(ConflictException)
    })
  })

  describe('list', () => {
    it('returns bookmarks with pagination', async () => {
      const bookmarks = Array.from({ length: 3 }, (_, i) => ({
        id: `bk-${i}`,
        message: { id: `msg-${i}` },
      }))
      prisma.messageBookmark.findMany.mockResolvedValue(bookmarks)

      const result = await service.list(userId)
      expect(result.bookmarks).toHaveLength(3)
      expect(result.hasMore).toBe(false)
    })

    it('looks up one server once and keeps the fields the panel renders', async () => {
      const author = { id: 'author', username: 'ada', displayName: 'Ada', avatarUrl: null }
      const preview = { id: 'preview', url: 'https://example.com', title: 'Example', description: null, imageUrl: null, siteName: 'Example' }
      prisma.messageBookmark.findMany.mockResolvedValue([
        {
          id: 'bk-1',
          message: {
            id: 'msg-1', content: 'Saved one', channelId: 'visible', directConversationId: null,
            author, attachments: [{ id: 'file' }], linkPreviews: [preview],
            channel: { id: 'visible', name: 'general', serverId: 'server-1' }
          }
        },
        {
          id: 'bk-2',
          message: {
            id: 'msg-2', content: 'Saved two', channelId: 'hidden', directConversationId: null,
            author, attachments: [], linkPreviews: [],
            channel: { id: 'hidden', name: 'secret', serverId: 'server-1' }
          }
        },
        {
          id: 'bk-3',
          message: {
            id: 'msg-3', content: 'Left DM', channelId: null, directConversationId: 'dm-1',
            author, attachments: [], linkPreviews: [], channel: null
          }
        }
      ])
      permissions.mockResolvedValue(new Map([['visible', Permission.VIEW_CHANNEL], ['hidden', 0n]]))
      prisma.directConversationMember.findMany.mockResolvedValue([])

      const result = await service.list(userId, 'cursor-1')

      expect(permissions).toHaveBeenCalledTimes(1)
      expect(permissions).toHaveBeenCalledWith('server-1', userId, ['visible', 'hidden'])
      expect(prisma.directConversationMember.findMany).toHaveBeenCalledTimes(1)
      expect(result.bookmarks).toHaveLength(1)
      expect(result.bookmarks[0].message).toMatchObject({
        content: 'Saved one',
        author,
        attachments: [{ id: 'file' }],
        linkPreviews: [preview],
        channel: { name: 'general' }
      })
      expect(prisma.messageBookmark.findMany).toHaveBeenCalledWith(expect.objectContaining({
        cursor: { id: 'cursor-1' },
        skip: 1
      }))
    })

    it('sets hasMore when more results available', async () => {
      const bookmarks = Array.from({ length: 51 }, (_, i) => ({
        id: `bk-${i}`,
        message: { id: `msg-${i}` },
      }))
      prisma.messageBookmark.findMany.mockResolvedValue(bookmarks)

      const result = await service.list(userId)
      expect(result.bookmarks).toHaveLength(50)
      expect(result.hasMore).toBe(true)
    })
  })

  describe('listIds', () => {
    it('returns array of message IDs', async () => {
      prisma.messageBookmark.findMany.mockResolvedValue([
        { messageId: 'msg-1' },
        { messageId: 'msg-2' },
      ])

      const ids = await service.listIds(userId)
      expect(ids).toEqual(['msg-1', 'msg-2'])
    })
  })

  describe('remove', () => {
    it('deletes a bookmark', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue({ id: 'bk-1' })
      prisma.messageBookmark.delete.mockResolvedValue({})

      await service.remove(userId, messageId)
      expect(prisma.messageBookmark.delete).toHaveBeenCalledWith({ where: { id: 'bk-1' } })
    })

    it('throws NotFoundException when not found', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue(null)
      await expect(service.remove(userId, messageId)).rejects.toThrow(NotFoundException)
    })
  })

  describe('check', () => {
    it('returns bookmarked true when exists', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue({ id: 'bk-1' })
      const result = await service.check(userId, messageId)
      expect(result).toEqual({ bookmarked: true })
    })

    it('returns bookmarked false when not exists', async () => {
      prisma.messageBookmark.findUnique.mockResolvedValue(null)
      const result = await service.check(userId, messageId)
      expect(result).toEqual({ bookmarked: false })
    })
  })

  describe('removeForServer', () => {
    it('deletes all bookmarks for a server', async () => {
      prisma.messageBookmark.deleteMany.mockResolvedValue({ count: 5 })

      await service.removeForServer(userId, 'server-1')
      expect(prisma.messageBookmark.deleteMany).toHaveBeenCalledWith({
        where: { userId, message: { channel: { serverId: 'server-1' } } },
      })
    })
  })
})
