import { Test } from '@nestjs/testing'
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { Permission } from '@chat/shared'
import { Prisma } from '../prisma-client'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { createMockPrismaService, type MockPrismaService } from '../__mocks__/prisma.mock'
import { SavedRepliesService } from './saved-replies.service'

describe('SavedRepliesService', () => {
  let service: SavedRepliesService
  let prisma: MockPrismaService
  let roles: { requirePermission: jest.Mock }

  beforeEach(async () => {
    prisma = createMockPrismaService()
    roles = { requirePermission: jest.fn().mockResolvedValue(Permission.SEND_MESSAGES) }
    const module = await Test.createTestingModule({
      providers: [
        SavedRepliesService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: roles }
      ]
    }).compile()
    service = module.get(SavedRepliesService)
  })

  it('lists replies for someone who can send messages', async () => {
    prisma.savedReply.findMany.mockResolvedValue([{ id: '1', name: 'meeting', body: 'We meet at 8.' }])
    await expect(service.list('server-1', 'user-1')).resolves.toEqual([
      { id: '1', name: 'meeting', body: 'We meet at 8.' }
    ])
    expect(roles.requirePermission).toHaveBeenCalledWith('server-1', 'user-1', Permission.SEND_MESSAGES)
  })

  it('hides replies from someone who cannot send messages', async () => {
    roles.requirePermission.mockRejectedValue(new ForbiddenException())
    await expect(service.list('server-1', 'user-1')).rejects.toThrow(ForbiddenException)
    expect(prisma.savedReply.findMany).not.toHaveBeenCalled()
  })

  it('lets a manager save a reply and refuses a 21st', async () => {
    prisma.savedReply.count.mockResolvedValue(20)
    await expect(service.create('server-1', 'user-1', 'meeting', 'We meet at 8.')).rejects.toThrow(BadRequestException)
    expect(roles.requirePermission).toHaveBeenCalledWith('server-1', 'user-1', Permission.MANAGE_SERVER)

    prisma.savedReply.count.mockResolvedValue(19)
    prisma.savedReply.create.mockResolvedValue({ id: '1', name: 'meeting', body: 'We meet at 8.' })
    await expect(service.create('server-1', 'user-1', 'meeting', 'We meet at 8.')).resolves.toMatchObject({
      name: 'meeting'
    })
  })

  it('rejects a duplicate name', async () => {
    prisma.savedReply.count.mockResolvedValue(0)
    prisma.savedReply.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: 'test' })
    )
    await expect(service.create('server-1', 'user-1', 'meeting', 'Later.')).rejects.toThrow(ConflictException)
  })

  it('edits the saved reply without touching messages', async () => {
    prisma.savedReply.findFirst.mockResolvedValue({ id: '1', serverId: 'server-1', name: 'meeting', body: 'Old' })
    prisma.savedReply.update.mockResolvedValue({ id: '1', name: 'meeting', body: 'New' })
    await service.update('server-1', 'user-1', '1', { body: 'New' })
    expect(prisma.savedReply.update).toHaveBeenCalledWith(expect.objectContaining({ data: { body: 'New' } }))
    expect(prisma.message.update).not.toHaveBeenCalled()
    expect(prisma.message.updateMany).not.toHaveBeenCalled()
  })
})
