import { Test } from '@nestjs/testing'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { InAppNotificationKind } from '../prisma-client'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { createMockPrismaService, type MockPrismaService } from '../__mocks__/prisma.mock'
import { RemindersService } from './reminders.service'

describe('RemindersService', () => {
  let service: RemindersService
  let prisma: MockPrismaService
  let notifications: { dispatch: jest.Mock }
  let roles: { requireChannelPermission: jest.Mock }

  const fireAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()

  beforeEach(async () => {
    prisma = createMockPrismaService()
    notifications = { dispatch: jest.fn().mockResolvedValue(undefined) }
    roles = { requireChannelPermission: jest.fn().mockResolvedValue(0n) }
    const module = await Test.createTestingModule({
      providers: [
        RemindersService,
        { provide: PrismaService, useValue: prisma },
        { provide: RolesService, useValue: roles },
        { provide: NotificationsService, useValue: notifications }
      ]
    }).compile()
    service = module.get(RemindersService)
  })

  it('reminds only the person who set it, and does not use the shared event reminder', async () => {
    prisma.message.findUnique.mockResolvedValue({
      deleted: false,
      channelId: 'channel-1',
      directConversationId: null,
      channel: { serverId: 'server-1' }
    })
    prisma.personalReminder.findFirst.mockResolvedValue(null)
    prisma.personalReminder.create.mockResolvedValue({
      id: 'rem-1',
      fireAt,
      messageId: 'message-1',
      eventId: null
    })

    await service.create('user-1', { messageId: 'message-1', fireAt })

    prisma.personalReminder.findMany.mockResolvedValue([
      {
        id: 'rem-1',
        userId: 'user-1',
        messageId: 'message-1',
        eventId: null,
        message: {
          deleted: false,
          content: 'See you at 8',
          channelId: 'channel-1',
          directConversationId: null,
          threadParentId: null,
          channel: { serverId: 'server-1' }
        },
        event: null
      }
    ])
    prisma.personalReminder.updateMany.mockResolvedValue({ count: 1 })

    await service.processDue()

    expect(notifications.dispatch).toHaveBeenCalledTimes(1)
    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        userIds: ['user-1'],
        kind: InAppNotificationKind.reminder,
        push: true,
        dedupeKey: 'personal:rem-1'
      })
    )
    expect(notifications.dispatch.mock.calls[0][0].kind).not.toBe(InAppNotificationKind.server_event)
    expect(notifications.dispatch.mock.calls[0][0].dedupeKey).not.toBe('event:message-1')
  })

  it('does not remind someone who cannot see the message', async () => {
    prisma.message.findUnique.mockResolvedValue({
      deleted: false,
      channelId: 'channel-1',
      directConversationId: null,
      channel: { serverId: 'server-1' }
    })
    roles.requireChannelPermission.mockRejectedValue(new ForbiddenException())
    await expect(service.create('user-1', { messageId: 'message-1', fireAt })).rejects.toThrow(ForbiddenException)
    expect(prisma.personalReminder.create).not.toHaveBeenCalled()
    expect(notifications.dispatch).not.toHaveBeenCalled()
  })

  it('drops a reminder when the message was deleted', async () => {
    prisma.personalReminder.findMany.mockResolvedValue([
      {
        id: 'rem-1',
        userId: 'user-1',
        messageId: 'message-1',
        eventId: null,
        message: { deleted: true, content: null, channelId: 'channel-1', directConversationId: null, threadParentId: null, channel: null },
        event: null
      }
    ])
    prisma.personalReminder.delete.mockResolvedValue({ id: 'rem-1' })
    await service.processDue()
    expect(prisma.personalReminder.delete).toHaveBeenCalledWith({ where: { id: 'rem-1' } })
    expect(notifications.dispatch).not.toHaveBeenCalled()
  })

  it('refuses an event the member cannot see', async () => {
    prisma.serverEvent.findUnique.mockResolvedValue(null)
    await expect(service.create('user-1', { eventId: 'event-1', fireAt })).rejects.toThrow(NotFoundException)
    expect(notifications.dispatch).not.toHaveBeenCalled()
  })
})
