import { Permission } from '@chat/shared'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'
import { createMockRedisService, MockRedisService } from '../__mocks__/redis.mock'
import {
  deliverChannelMessage,
  deliverDmMessage,
  type MessageNotificationsContext
} from './message-notifications'

const VIEW_AND_SEND = Permission.VIEW_CHANNEL | Permission.SEND_MESSAGES

function makeCtx(prisma: MockPrismaService, redis: MockRedisService) {
  const inApp = {
    recordMentions: jest.fn().mockResolvedValue(undefined),
    recordChannelMessage: jest.fn().mockResolvedValue(undefined),
    recordThreadActivity: jest.fn().mockResolvedValue(undefined),
    recordDmMessages: jest.fn().mockResolvedValue(undefined),
    resolveThreadParticipantUserIds: jest.fn().mockResolvedValue([]),
    record: jest.fn().mockResolvedValue(undefined)
  }
  const readState = {
    resolveMentions: jest.fn().mockResolvedValue({ userIds: [], everyone: false, here: false }),
    incrementMention: jest.fn().mockResolvedValue(undefined),
    incrementDmMention: jest.fn().mockResolvedValue(undefined)
  }
  const push = {
    sendToUsers: jest.fn().mockResolvedValue(undefined)
  }
  const roles = {
    getChannelPermissions: jest.fn().mockResolvedValue(VIEW_AND_SEND),
    getChannelPermissionsForUsers: jest.fn().mockImplementation(
      async (_s: string, _c: string, ids: string[]) => new Map(ids.map((id) => [id, VIEW_AND_SEND]))
    )
  }
  const linkPreviews = {
    generatePreviews: jest.fn().mockResolvedValue([])
  }
  const emitToChannel = jest.fn()
  const emitToDm = jest.fn()
  const isUserActivelyEngaged = jest.fn().mockReturnValue(false)
  const getOnlineUserIds = jest.fn().mockReturnValue([])

  const ctx: MessageNotificationsContext = {
    prisma: prisma as any,
    push: push as any,
    redis: redis as any,
    roles: roles as any,
    inApp: inApp as any,
    readState: readState as any,
    linkPreviews: linkPreviews as any,
    isUserActivelyEngaged,
    getOnlineUserIds,
    emitToChannel,
    joinDmMemberRooms: jest.fn(),
    emitToDm
  }

  return { ctx, inApp, readState, push, roles, linkPreviews, emitToChannel, emitToDm, isUserActivelyEngaged }
}

async function flush() {
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
}

describe('deliverChannelMessage', () => {
  let prisma: MockPrismaService
  let redis: MockRedisService

  beforeEach(() => {
    prisma = createMockPrismaService()
    redis = createMockRedisService()
    redis.client.hgetall.mockResolvedValue({})
    prisma.channel.findUnique.mockResolvedValue({ name: 'general', serverId: 'srv-1' })
    prisma.serverMember.findMany.mockImplementation(async (args: any) => {
      const all = [
        { userId: 'sender', notifLevel: 'all' },
        { userId: 'r1', notifLevel: 'all' },
        { userId: 'r2', notifLevel: 'all' }
      ]
      const excludeId = args?.where?.NOT?.userId
      const inSet = args?.where?.userId?.in as string[] | undefined
      let rows = all
      if (excludeId) rows = rows.filter((m) => m.userId !== excludeId)
      if (inSet) rows = rows.filter((m) => inSet.includes(m.userId))
      return rows
    })
    prisma.channelNotifPref.findMany.mockResolvedValue([])
    prisma.serverMember.findUnique.mockResolvedValue({ notifLevel: 'all' })
    prisma.message.findUnique.mockResolvedValue(null)
    prisma.message.findMany.mockResolvedValue([])
  })

  it('emits message:new with mention fields and routes through unified pipeline (REST/bot path)', async () => {
    const { ctx, inApp, readState, push, emitToChannel } = makeCtx(prisma, redis)
    readState.resolveMentions.mockResolvedValue({ userIds: ['r1'], everyone: false, here: false })

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      channelName: 'general',
      message: {
        id: 'm-1',
        content: 'hello @bob',
        author: { id: 'sender', username: 'alice', displayName: 'Alice' },
        attachments: []
      },
      senderId: 'sender'
    })
    await flush()

    expect(emitToChannel).toHaveBeenCalledWith(
      'ch-1',
      'message:new',
      expect.objectContaining({
        id: 'm-1',
        serverId: 'srv-1',
        mentionedUserIds: ['r1'],
        mentionEveryone: false,
        mentionHere: false
      })
    )
    expect(readState.incrementMention).toHaveBeenCalledWith('ch-1', ['r1'])
    expect(ctx.getOnlineUserIds).not.toHaveBeenCalled()
    expect(inApp.recordMentions).toHaveBeenCalledWith(
      ['r1'],
      expect.objectContaining({ messageId: 'm-1', channelName: 'general' })
    )
    expect(inApp.recordChannelMessage).toHaveBeenCalled()
    expect(push.sendToUsers).toHaveBeenCalled()
  })

  it('records coalesced channel_message rows for non-mentioned recipients with VIEW_CHANNEL', async () => {
    const { ctx, inApp } = makeCtx(prisma, redis)

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      message: {
        id: 'm-1',
        content: 'hi everyone',
        author: { id: 'sender', username: 'alice' }
      },
      senderId: 'sender'
    })
    await flush()

    expect(inApp.recordChannelMessage).toHaveBeenCalledWith(
      ['r1', 'r2'],
      expect.objectContaining({
        serverId: 'srv-1',
        channelId: 'ch-1',
        messageId: 'm-1'
      })
    )
  })

  it('filters large fan-outs through batch permissions instead of per-user queries', async () => {
    const { ctx, inApp, roles } = makeCtx(prisma, redis)
    const ids = Array.from({ length: 5000 }, (_, i) => `u${i}`)
    prisma.serverMember.findMany.mockResolvedValue(ids.map((userId) => ({ userId })))
    roles.getChannelPermissionsForUsers.mockImplementation(
      async (_s: string, _c: string, users: string[]) =>
        new Map(users.filter((id) => id !== 'u0').map((id) => [id, VIEW_AND_SEND]))
    )
    await deliverChannelMessage(ctx, {
      serverId: 'srv-1', channelId: 'ch-1', channelName: 'general',
      message: { id: 'm1', content: 'hello' }, senderId: 'sender', skipPush: true
    })
    await flush()
    expect(roles.getChannelPermissions).not.toHaveBeenCalled()
    expect(inApp.recordChannelMessage).toHaveBeenCalledWith(ids.slice(1), expect.anything())
  })

  it('checks only the direct mention before broadcasting and reuses it during background delivery', async () => {
    const { ctx, emitToChannel, roles, readState } = makeCtx(prisma, redis)
    const others = Array.from({ length: 4998 }, (_, i) => `other-${i}`)
    prisma.serverMember.findMany.mockResolvedValue(['target', ...others].map(userId => ({ userId })))
    readState.resolveMentions.mockResolvedValue({ userIds: ['target'], everyone: false, here: false })
    emitToChannel.mockImplementation(() => {
      expect(prisma.serverMember.findMany).not.toHaveBeenCalled()
      expect(roles.getChannelPermissionsForUsers.mock.calls).toEqual([['s', 'c', ['target']]])
    })
    await deliverChannelMessage(ctx, {
      serverId: 's', channelId: 'c', channelName: 'general', senderId: 'sender',
      message: { id: 'm', content: '@target' }, skipPush: true
    })
    await flush()
    expect(emitToChannel).toHaveBeenCalledTimes(1)
    expect(roles.getChannelPermissionsForUsers.mock.calls[1][2]).toEqual(others)
  })

  describe('replies', () => {
    it('shares root delivery reads while preserving distinct in-app and push eligibility', async () => {
      const { ctx, inApp, push, roles, isUserActivelyEngaged } = makeCtx(prisma, redis)
      prisma.serverMember.findMany.mockResolvedValue([
        { userId: 'engaged', notifLevel: 'all', user: { isBot: false } },
        { userId: 'away', notifLevel: 'all', user: { isBot: false } },
        { userId: 'muted', notifLevel: 'none', user: { isBot: false } },
        { userId: 'mentions', notifLevel: 'mentions', user: { isBot: false } },
        { userId: 'bot', notifLevel: 'all', user: { isBot: true } }
      ])
      isUserActivelyEngaged.mockImplementation((id: string) => id === 'engaged')
      await deliverChannelMessage(ctx, { serverId: 'srv-1', channelId: 'ch-1', channelName: 'general', message: { id: 'root', content: 'plain' }, senderId: 'sender' })
      await flush()
      expect(prisma.serverMember.findMany).toHaveBeenCalledTimes(1)
      expect(roles.getChannelPermissionsForUsers).toHaveBeenCalledTimes(1)
      // The durable facade continues to apply its own preference policy.
      expect(inApp.recordChannelMessage).toHaveBeenCalledWith(['engaged', 'away', 'muted', 'mentions'], expect.anything())
      expect(push.sendToUsers).toHaveBeenCalledWith(['away', 'bot'], expect.anything())
    })

    const replyMessage = {
      id: 'm-2',
      content: 'sure thing',
      replyToId: 'm-1',
      author: { id: 'sender', username: 'alice' }
    }

    it('records a reply row for the author of the message being replied to', async () => {
      const { ctx, inApp } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        channelName: 'general',
        message: replyMessage,
        senderId: 'sender'
      })
      await flush()

      expect(inApp.record).toHaveBeenCalledWith(
        ['r1'],
        expect.objectContaining({
          kind: 'reply',
          dedupeKey: 'reply:m-2',
          payload: expect.objectContaining({ channelId: 'ch-1', replyToId: 'm-1' })
        })
      )
    })

    it('pushes to the reply target alongside mentions so a mentions-only pref still delivers', async () => {
      const { ctx, push } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: replyMessage,
        senderId: 'sender'
      })
      await flush()

      expect(push.sendToUsers).toHaveBeenCalled()
    })

    it('does not record a reply row when the sender replies to themselves', async () => {
      const { ctx, inApp } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'sender' })

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: replyMessage,
        senderId: 'sender'
      })
      await flush()

      expect(inApp.record).not.toHaveBeenCalled()
    })

    it('lets the mention row win when the reply target is also @-mentioned', async () => {
      const { ctx, inApp, readState } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })
      readState.resolveMentions.mockResolvedValue({
        userIds: ['r1'],
        everyone: false,
        here: false
      })

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: { ...replyMessage, content: 'sure @bob' },
        senderId: 'sender'
      })
      await flush()

      expect(inApp.recordMentions).toHaveBeenCalledWith(['r1'], expect.anything())
      expect(inApp.record).not.toHaveBeenCalled()
    })

    it('does not record a reply row when the target cannot view the channel', async () => {
      const { ctx, inApp, roles } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })
      roles.getChannelPermissions.mockImplementation(async (_s: string, _c: string, uid: string) =>
        uid === 'r1' ? 0n : VIEW_AND_SEND
      )
      roles.getChannelPermissionsForUsers.mockImplementation(async (_s: string, _c: string, ids: string[]) =>
        new Map(ids.map(id => [id, id === 'r1' ? 0n : VIEW_AND_SEND])))

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: replyMessage,
        senderId: 'sender'
      })
      await flush()

      expect(inApp.record).not.toHaveBeenCalled()
    })

    it('excludes the reply target from the coalesced channel_message row', async () => {
      const { ctx, inApp } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: replyMessage,
        senderId: 'sender'
      })
      await flush()

      expect(inApp.recordChannelMessage).toHaveBeenCalledWith(['r2'], expect.anything())
    })

    it.each([
      ['none', null, false], ['none', 'mentions', true], ['all', 'none', false]
    ])('honors server %s and channel %s preferences for a reply', async (serverLevel, channelLevel, allowed) => {
      const { ctx, emitToChannel } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })
      prisma.serverMember.findUnique.mockResolvedValue({ notifLevel: serverLevel })
      prisma.channelNotifPref.findUnique.mockResolvedValue(channelLevel && { level: channelLevel })
      await deliverChannelMessage(ctx, {
        serverId: 'srv-1', channelId: 'ch-1', channelName: 'general', message: replyMessage, senderId: 'sender'
      })
      await flush()
      expect(emitToChannel).toHaveBeenCalledWith('ch-1', 'message:new',
        expect.objectContaining({ replyTargetId: allowed ? 'r1' : null }))
    })

    it('leaves thread replies to the thread_reply row rather than doubling up', async () => {
      const { ctx, inApp } = makeCtx(prisma, redis)
      prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })
      inApp.resolveThreadParticipantUserIds.mockResolvedValue(['r1'])

      await deliverChannelMessage(ctx, {
        serverId: 'srv-1',
        channelId: 'ch-1',
        message: { ...replyMessage, threadParentId: 'parent-1' },
        senderId: 'sender'
      })
      await flush()

      expect(inApp.record).not.toHaveBeenCalled()
      expect(inApp.recordThreadActivity).toHaveBeenCalled()
    })
  })

  it('skips push for users actively looking at the app', async () => {
    const { ctx, push, isUserActivelyEngaged } = makeCtx(prisma, redis)
    isUserActivelyEngaged.mockImplementation((uid: string) => uid === 'r1')

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      message: {
        id: 'm-1',
        content: 'hi',
        author: { id: 'sender', username: 'alice' }
      },
      senderId: 'sender'
    })
    await flush()

    expect(push.sendToUsers).toHaveBeenCalledTimes(1)
    const [recipients] = push.sendToUsers.mock.calls[0]
    expect(recipients).toEqual(['r2'])
  })

  it('skips push and in-app entirely for welcome messages', async () => {
    const { ctx, inApp, push, emitToChannel } = makeCtx(prisma, redis)

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'welcome',
      channelName: 'welcome',
      message: {
        id: 'welcome-1',
        content: 'Welcome!',
        author: null
      },
      senderId: null,
      senderDisplayName: 'My Server',
      skipPush: true,
      skipInApp: true,
      skipLinkPreviews: true
    })
    await flush()

    expect(emitToChannel).toHaveBeenCalledWith(
      'welcome',
      'message:new',
      expect.objectContaining({ id: 'welcome-1', serverId: 'srv-1' })
    )
    expect(inApp.recordMentions).not.toHaveBeenCalled()
    expect(inApp.recordChannelMessage).not.toHaveBeenCalled()
    expect(push.sendToUsers).not.toHaveBeenCalled()
  })

  it('routes thread replies through sendPushToThreadParticipants (not channel push)', async () => {
    const { ctx, inApp, push } = makeCtx(prisma, redis)
    prisma.message.findUnique.mockResolvedValue({ authorId: 'parent-author' })
    prisma.message.findMany.mockResolvedValue([{ authorId: 'replier' }])
    prisma.serverMember.findMany.mockImplementation(async (args: any) => {
      const all = [
        { userId: 'parent-author', notifLevel: 'all' },
        { userId: 'replier', notifLevel: 'all' }
      ]
      const inSet = args?.where?.userId?.in as string[] | undefined
      return inSet ? all.filter((m) => inSet.includes(m.userId)) : all
    })
    inApp.resolveThreadParticipantUserIds.mockResolvedValue(['parent-author', 'replier'])

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      message: {
        id: 'reply-1',
        content: 'thread reply',
        author: { id: 'sender', username: 'alice' },
        threadParentId: 'parent-1'
      },
      senderId: 'sender',
      threadUpdate: { parentId: 'parent-1', threadCount: 2 }
    })
    await flush()

    expect(inApp.recordThreadActivity).toHaveBeenCalled()
    expect(inApp.recordChannelMessage).not.toHaveBeenCalled()
    expect(push.sendToUsers).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ title: expect.stringContaining('replied in a thread') })
    )
  })

  it('pushes a thread mention to an away member who has never participated in the thread', async () => {
    const { ctx, inApp, readState, push } = makeCtx(prisma, redis)
    prisma.message.findUnique.mockResolvedValue({ authorId: 'r1' })
    prisma.message.findMany.mockResolvedValue([{ authorId: 'r1' }])
    inApp.resolveThreadParticipantUserIds.mockResolvedValue(['r1'])
    readState.resolveMentions.mockResolvedValue({ userIds: ['r2'], everyone: false, here: false })

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      senderId: 'sender',
      message: { id: 'reply-1', threadParentId: 'parent-1', content: 'Hello @r2' }
    })
    await flush()

    expect(inApp.recordMentions).toHaveBeenCalledWith(['r2'], expect.objectContaining({ messageId: 'reply-1' }))
    const recipients = push.sendToUsers.mock.calls
      .filter(([, payload]) => payload.url === '/channels/srv-1/ch-1?m=reply-1&thread=parent-1')
      .flatMap(([ids]) => ids as string[])
    expect(recipients.filter((id) => id === 'r2')).toHaveLength(1)
  })

  it('uses senderDisplayName for synthetic webhook senders', async () => {
    const { ctx, push } = makeCtx(prisma, redis)

    await deliverChannelMessage(ctx, {
      serverId: 'srv-1',
      channelId: 'ch-1',
      message: {
        id: 'wh-1',
        content: 'webhook says hi',
        author: null
      },
      senderId: null,
      senderDisplayName: 'GitHub'
    })
    await flush()

    expect(push.sendToUsers).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ title: 'GitHub' })
    )
  })
})

describe('deliverDmMessage', () => {
  let prisma: MockPrismaService
  let redis: MockRedisService

  beforeEach(() => {
    prisma = createMockPrismaService()
    redis = createMockRedisService()
    redis.client.mget.mockResolvedValue([null])
    prisma.directConversationMember.findMany.mockResolvedValue([
      { userId: 'sender' },
      { userId: 'other' }
    ])
  })

  it('delivers muted messages and tracks unread without bell rows or push', async () => {
    prisma.directConversationMember.findMany.mockResolvedValue([{ userId: 'sender' }, { userId: 'other', muted: true }])
    const { ctx, readState, inApp, push, emitToDm } = makeCtx(prisma, redis)
    await deliverDmMessage(ctx, { conversationId: 'conv', message: { id: 'm', content: 'hi' }, senderId: 'sender' })
    await flush()
    expect(emitToDm).toHaveBeenCalled()
    expect(prisma.directConversationMember.findMany).toHaveBeenCalledTimes(1)
    expect(ctx.joinDmMemberRooms).toHaveBeenCalledWith('conv', ['sender', 'other'])
    expect(readState.incrementDmMention).toHaveBeenCalledWith('conv', ['other'])
    expect(inApp.recordDmMessages).not.toHaveBeenCalled()
    expect(push.sendToUsers).not.toHaveBeenCalled()
  })

  it('emits dm:new, increments DM mention, records DM in-app, and pushes to offline members', async () => {
    const { ctx, readState, inApp, push, emitToDm } = makeCtx(prisma, redis)

    await deliverDmMessage(ctx, {
      conversationId: 'conv-1',
      message: {
        id: 'dm-1',
        content: 'hi',
        author: { id: 'sender', username: 'alice' }
      },
      senderId: 'sender'
    })
    await flush()

    expect(emitToDm).toHaveBeenCalledWith(
      'conv-1',
      'dm:new',
      expect.objectContaining({ id: 'dm-1', conversationId: 'conv-1' })
    )
    expect(readState.incrementDmMention).toHaveBeenCalledWith('conv-1', ['other'])
    expect(inApp.recordDmMessages).toHaveBeenCalledWith(
      ['other'],
      expect.objectContaining({ conversationId: 'conv-1', messageId: 'dm-1' })
    )
    expect(push.sendToUsers).toHaveBeenCalledWith(['other'], expect.any(Object))
  })

  it('does not immediately push while a DM may be shown by a foreground session', async () => {
    const { ctx, push, isUserActivelyEngaged } = makeCtx(prisma, redis)
    isUserActivelyEngaged.mockReturnValue(true)

    await deliverDmMessage(ctx, {
      conversationId: 'conv-1',
      message: {
        id: 'dm-1',
        content: 'hi',
        author: { id: 'sender', username: 'alice' }
      },
      senderId: 'sender'
    })
    await flush()

    expect(push.sendToUsers).not.toHaveBeenCalled()
  })

  it('falls back to push when the foreground session never presents the DM', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] })
    try {
      const { ctx, inApp, push, isUserActivelyEngaged } = makeCtx(prisma, redis)
      isUserActivelyEngaged.mockReturnValue(true)

      await deliverDmMessage(ctx, {
        conversationId: 'conv-1',
        message: { id: 'dm-1', content: 'Hello' },
        senderId: 'sender'
      })
      await flush()
      expect(inApp.recordDmMessages).toHaveBeenCalledWith(['other'], expect.objectContaining({ messageId: 'dm-1' }))

      await jest.advanceTimersByTimeAsync(10_000)
      await flush()
      expect(push.sendToUsers).toHaveBeenCalledWith(['other'], expect.objectContaining({
        url: '/channels/@me/conv-1?m=dm-1'
      }))
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps a DM off push after a foreground device presents that exact message', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] })
    try {
      const { ctx, push, isUserActivelyEngaged } = makeCtx(prisma, redis)
      isUserActivelyEngaged.mockReturnValue(true)
      redis.client.mget.mockResolvedValue(['1'])
      await deliverDmMessage(ctx, {
        conversationId: 'conv-1', message: { id: 'dm-1', content: 'Hello' }, senderId: 'sender'
      })
      await jest.advanceTimersByTimeAsync(2_000)
      expect(redis.client.mget).toHaveBeenCalledWith('notification:presented:other:dm-1')
      expect(push.sendToUsers).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })
})
