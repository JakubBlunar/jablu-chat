import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit
} from '@nestjs/common'
import { Permission } from '@chat/shared'
import { InAppNotificationKind, Prisma } from '../prisma-client'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import { personalReminderPushCopy } from '../push/push-copy'
import { RolesService } from '../roles/roles.service'

const MIN_LEAD_MS = 30_000
const MAX_LEAD_MS = 366 * 24 * 60 * 60 * 1000
const POLL_MS = 30_000

type DueReminder = {
  id: string
  userId: string
  messageId: string | null
  eventId: string | null
  message: {
    deleted: boolean
    content: string | null
    channelId: string | null
    directConversationId: string | null
    threadParentId: string | null
    channel: { serverId: string } | null
  } | null
  event: { name: string; serverId: string; status: string } | null
}

@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RemindersService.name)
  private timer: ReturnType<typeof setInterval> | null = null
  private kickoff: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RolesService,
    private readonly notifications: NotificationsService
  ) {}

  onModuleInit() {
    this.kickoff = setTimeout(() => void this.processDue(), 5000)
    this.timer = setInterval(() => void this.processDue(), POLL_MS)
  }

  onModuleDestroy() {
    if (this.kickoff) clearTimeout(this.kickoff)
    if (this.timer) clearInterval(this.timer)
  }

  async create(userId: string, input: { messageId?: string; eventId?: string; fireAt: string }) {
    const hasMessage = !!input.messageId
    const hasEvent = !!input.eventId
    if (hasMessage === hasEvent) throw new BadRequestException('Choose a message or an event')
    const fireAt = new Date(input.fireAt)
    const lead = fireAt.getTime() - Date.now()
    if (Number.isNaN(fireAt.getTime()) || lead < MIN_LEAD_MS || lead > MAX_LEAD_MS) {
      throw new BadRequestException('Choose a time in the future, within a year')
    }

    if (input.messageId) await this.assertCanSeeMessage(userId, input.messageId)
    if (input.eventId) await this.assertCanSeeEvent(userId, input.eventId)

    const where = input.messageId
      ? { userId, messageId: input.messageId }
      : { userId, eventId: input.eventId }
    const existing = await this.prisma.personalReminder.findFirst({ where })
    if (existing) {
      return this.prisma.personalReminder.update({
        where: { id: existing.id },
        data: { fireAt, firedAt: null },
        select: { id: true, fireAt: true, messageId: true, eventId: true }
      })
    }
    try {
      return await this.prisma.personalReminder.create({
        data: { userId, messageId: input.messageId, eventId: input.eventId, fireAt },
        select: { id: true, fireAt: true, messageId: true, eventId: true }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.personalReminder.findFirst({ where })
        if (!again) throw error
        return this.prisma.personalReminder.update({
          where: { id: again.id },
          data: { fireAt, firedAt: null },
          select: { id: true, fireAt: true, messageId: true, eventId: true }
        })
      }
      throw error
    }
  }

  async cancel(userId: string, input: { messageId?: string; eventId?: string }) {
    if (!!input.messageId === !!input.eventId) throw new BadRequestException('Choose a message or an event')
    const result = await this.prisma.personalReminder.deleteMany({
      where: input.messageId ? { userId, messageId: input.messageId } : { userId, eventId: input.eventId }
    })
    if (result.count === 0) throw new NotFoundException('Reminder not found')
  }

  async processDue() {
    const due = (await this.prisma.personalReminder.findMany({
      where: { firedAt: null, fireAt: { lte: new Date() } },
      take: 20,
      orderBy: { fireAt: 'asc' },
      include: {
        message: {
          select: {
            deleted: true,
            content: true,
            channelId: true,
            directConversationId: true,
            threadParentId: true,
            channel: { select: { serverId: true } }
          }
        },
        event: { select: { name: true, serverId: true, status: true } }
      }
    })) as DueReminder[]

    for (const reminder of due) {
      if (this.gone(reminder)) {
        try {
          await this.prisma.personalReminder.delete({ where: { id: reminder.id } })
        } catch {
          // The row can disappear when the message or event is deleted.
        }
        continue
      }
      const claimed = await this.prisma.personalReminder.updateMany({
        where: { id: reminder.id, firedAt: null },
        data: { firedAt: new Date() }
      })
      if (claimed.count !== 1) continue
      try {
        await this.dispatch(reminder)
      } catch (error) {
        this.logger.warn(`Reminder ${reminder.id} failed to send`, error)
        await this.prisma.personalReminder.update({ where: { id: reminder.id }, data: { firedAt: null } })
      }
    }
  }

  private gone(reminder: DueReminder) {
    if (reminder.messageId) return !reminder.message || reminder.message.deleted
    if (!reminder.event || reminder.event.status === 'cancelled' || reminder.event.status === 'completed') return true
    return false
  }

  private async dispatch(reminder: DueReminder) {
    const label = reminder.message
      ? (reminder.message.content?.trim().slice(0, 140) || 'Message')
      : (reminder.event?.name ?? 'Event')
    const copy = personalReminderPushCopy(label)
    const serverId = reminder.message?.channel?.serverId ?? reminder.event?.serverId
    await this.notifications.dispatch({
      userIds: [reminder.userId],
      kind: InAppNotificationKind.reminder,
      dedupeKey: `personal:${reminder.id}`,
      payload: {
        messageId: reminder.messageId,
        eventId: reminder.eventId,
        channelId: reminder.message?.channelId,
        conversationId: reminder.message?.directConversationId,
        threadParentId: reminder.message?.threadParentId ?? null,
        serverId,
        eventName: reminder.event?.name,
        snippet: label
      },
      title: copy.en.title,
      body: copy.en.body,
      localized: copy,
      url: serverId ? `/channels/${serverId}` : undefined,
      push: true
    })
  }

  private async assertCanSeeMessage(userId: string, messageId: string) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: {
        deleted: true,
        channelId: true,
        directConversationId: true,
        channel: { select: { serverId: true } }
      }
    })
    if (!message || message.deleted) throw new NotFoundException('Message not found')
    if (message.channelId && message.channel?.serverId) {
      await this.roles.requireChannelPermission(
        message.channel.serverId,
        message.channelId,
        userId,
        Permission.VIEW_CHANNEL
      )
      return
    }
    if (message.directConversationId) {
      const member = await this.prisma.directConversationMember.findUnique({
        where: { conversationId_userId: { conversationId: message.directConversationId, userId } }
      })
      if (!member) throw new ForbiddenException('Not a member of this conversation')
      return
    }
    throw new NotFoundException('Message not found')
  }

  private async assertCanSeeEvent(userId: string, eventId: string) {
    const event = await this.prisma.serverEvent.findUnique({ where: { id: eventId } })
    if (!event || event.status === 'cancelled' || event.status === 'completed') {
      throw new NotFoundException('Event not found')
    }
    const member = await this.prisma.serverMember.findUnique({
      where: { userId_serverId: { userId, serverId: event.serverId } }
    })
    if (!member) throw new ForbiddenException('You are not a member of this server')
  }
}
