import { ForbiddenException } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import { ChatGateway } from './gateway.gateway'
import { Server } from 'socket.io'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { RolesService } from '../roles/roles.service'
import { MessagesService } from '../messages/messages.service'
import { PollsService } from '../messages/polls.service'
import { AutoModService } from '../automod/automod.service'
import { DmService } from '../dm/dm.service'
import { LinkPreviewService } from '../messages/link-preview.service'
import { WsJwtGuard } from './ws-jwt.guard'
import { EventBusService } from '../events/event-bus.service'
import { ReadStateService } from '../read-state/read-state.service'
import { PushService } from '../push/push.service'
import { InAppNotificationsService } from '../in-app-notifications/in-app-notifications.service'
import { NotificationsService } from '../notifications/notifications.service'
import { createMockPrismaService, MockPrismaService } from '../__mocks__/prisma.mock'
import { createMockRedisService, MockRedisService } from '../__mocks__/redis.mock'

// Silence gateway init side-effects (WebSocket setup, intervals)
jest.mock('./gateway-event-listeners', () => ({ registerEventListeners: jest.fn() }))

function makeDeps(prisma: MockPrismaService, redis: MockRedisService) {
  const events = {
    emit: jest.fn(),
    on: jest.fn(),
    off: jest.fn()
  }
  return {
    events,
    messages: {} as any,
    polls: {} as any,
    automod: {} as any,
    dm: {} as any,
    linkPreviews: {} as any,
    wsJwtGuard: {} as any,
    readState: {} as any,
    push: {} as any,
    inApp: {
      markChannelRead: jest.fn(),
      markDmRead: jest.fn(),
      markServerChannelsRead: jest.fn()
    } as any,
    notifications: {
      dispatch: jest.fn().mockResolvedValue(undefined),
      setEngagementCheck: jest.fn()
    } as any,
    roles: { getAllChannelPermissions: jest.fn() } as any,
    prisma,
    redis,
    events_obj: events
  }
}

describe('ChatGateway', () => {
  let gateway: ChatGateway
  let prisma: MockPrismaService
  let redis: MockRedisService
  let deps: ReturnType<typeof makeDeps>

  beforeEach(async () => {
    prisma = createMockPrismaService()
    redis = createMockRedisService()

    deps = makeDeps(prisma, redis)

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
        { provide: RolesService, useValue: deps.roles },
        { provide: MessagesService, useValue: deps.messages },
        { provide: PollsService, useValue: deps.polls },
        { provide: AutoModService, useValue: deps.automod },
        { provide: DmService, useValue: deps.dm },
        { provide: LinkPreviewService, useValue: deps.linkPreviews },
        { provide: WsJwtGuard, useValue: { canActivate: jest.fn().mockReturnValue(true) } },
        { provide: EventBusService, useValue: deps.events_obj },
        { provide: ReadStateService, useValue: deps.readState },
        { provide: PushService, useValue: deps.push },
        { provide: InAppNotificationsService, useValue: deps.inApp },
        { provide: NotificationsService, useValue: deps.notifications }
      ]
    })
      .overrideGuard(WsJwtGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile()

    gateway = module.get(ChatGateway)
  })

  describe('rich activity privacy', () => {
    const report = { kind: 'game' as const, name: 'Skyrim', appId: '489830', executable: 'skyrimse.exe', sequence: 1 }
    let client: any
    let emit: jest.Mock
    beforeEach(() => {
      client = { id: 'desktop', connected: true, data: { user: { id: 'player' }, serverIds: [] } }
      emit = jest.fn()
      gateway.server = { to: jest.fn(() => ({ emit })) } as any
      prisma.user.findUnique.mockResolvedValue({ activityShareEnabled: true, activityShareGames: true, activityShareMusic: true, activityDefaultSharing: 'friends_only' })
      prisma.serverMember.findMany.mockResolvedValue([])
      prisma.registeredGame.findMany.mockResolvedValue([])
      prisma.friendship.findMany.mockResolvedValue([{ requesterId: 'player', addresseeId: 'friend' }])
    })

    it('enforces a hidden Steam identity and invisible presence on the gateway', async () => {
      prisma.registeredGame.findMany.mockResolvedValue([{ name: 'Renamed Skyrim', steamAppId: '489830', executable: null }])
      await gateway.onActivityUpdate(client, report)
      expect(emit).not.toHaveBeenCalled()
      prisma.registeredGame.findMany.mockResolvedValue([])
      gateway.manualPresence.set('player', { status: 'offline', expiresAt: null })
      await gateway.onActivityUpdate(client, { ...report, sequence: 2 })
      expect(emit).not.toHaveBeenCalled()
    })

    it('revokes an active report after privacy changes on another device', async () => {
      await gateway.onActivityUpdate(client, report)
      expect(gateway['richActivity'].snapshot('friend').activities.player.name).toBe('Skyrim')
      prisma.user.findUnique.mockResolvedValue({ activityShareEnabled: false })
      await gateway.refreshActivity('player')
      expect(gateway['richActivity'].snapshot('friend').activities).toEqual({})
      expect(emit).toHaveBeenCalledWith('user:activity', expect.objectContaining({ userId: 'player', activity: null }))
    })

    it('cleans up an owner with no server memberships while web remains online', async () => {
      await gateway.onActivityUpdate(client, report)
      gateway['onlineUsers'].set('player', 2)
      await gateway.handleDisconnect(client)
      expect(gateway['richActivity'].snapshot('friend').activities).toEqual({})
      expect(gateway['onlineUsers'].get('player')).toBe(1)
    })
  })

  it('records a compact handshake before authentication finishes', async () => {
    let failAuth!: (error: Error) => void
    const authenticateClient = jest.fn(
      () =>
        new Promise((_, reject) => {
          failAuth = reject
        })
    )
    ;(gateway as unknown as { wsJwtGuard: { authenticateClient: typeof authenticateClient } }).wsJwtGuard = {
      authenticateClient
    }
    const client = {
      data: {} as { compactMessages?: boolean },
      handshake: { auth: { messageActivityVersion: 1 } },
      disconnect: jest.fn()
    }
    const pending = gateway.handleConnection(client as never)
    expect(client.data.compactMessages).toBe(true)
    failAuth(new Error('Unauthorized'))
    await pending
    expect(client.disconnect).toHaveBeenCalledWith(true)
  })

  it('acknowledges a duplicate DM without notifying recipients or running commands again', async () => {
    deps.dm.createMessage = jest.fn().mockResolvedValue({ id: 'message-id', content: '/test', replayed: true })
    const client = { data: { user: { id: 'user-id' } } }
    const result = await gateway.onDmSend(client as Parameters<ChatGateway['onDmSend']>[0], {
      conversationId: 'conversation-id',
      content: '/test',
      clientMessageId: 'message-id'
    })
    expect(result).toEqual({ ok: true, message: { id: 'message-id', content: '/test' } })
    expect(deps.notifications.dispatch).not.toHaveBeenCalled()
    expect(deps.events.emit).not.toHaveBeenCalled()
  })

  it('repairs only missing DM devices with the Socket.IO adapter, including a second session for a joined user', async () => {
    gateway.server = new Server()
    const ns = gateway.server.of('/')
    const room = 'dm:conversation'
    function device(id: string, rooms: string[]) {
      ns.adapter.addAll(id, new Set(rooms))
      const join = jest.fn((newRooms: string[]) => ns.adapter.addAll(id, new Set(newRooms)))
      ns.sockets.set(id, { id, join } as never)
      return join
    }
    const first = device('first', ['user:member', room])
    const second = device('second', ['user:member'])
    const outside = device('outside', ['user:outside'])
    const fetch = jest.spyOn(ns.adapter, 'fetchSockets')
    const repair = gateway.messageNotificationsContext().joinDmMemberRooms
    repair('conversation', [])
    expect(second).not.toHaveBeenCalled()
    prisma.directConversationMember.findMany.mockResolvedValue([
      { userId: 'member', muted: false }, { userId: 'offline', muted: true }
    ])
    deps.dm.createMessage = jest.fn().mockResolvedValue({ id: 'socket-message' })
    deps.readState.incrementDmMention = jest.fn().mockResolvedValue(undefined)
    const emit = jest.spyOn(gateway, 'emitToDm').mockImplementation(() => {
      expect(ns.adapter.rooms.get(room)).toEqual(new Set(['first', 'second']))
    })
    const sent = await gateway.onDmSend({ data: { user: { id: 'member' } } } as never, { conversationId: 'conversation' })
    expect(sent.ok).toBe(true)
    expect(prisma.directConversationMember.findMany).toHaveBeenCalledTimes(1)

    const { registerEventListeners } = jest.requireActual<typeof import('./gateway-event-listeners')>('./gateway-event-listeners')
    registerEventListeners(gateway)
    const rest = deps.events.on.mock.calls.find(([event]) => event === 'rest:dm:created')![1]
    await rest({ conversationId: 'conversation', message: { id: 'rest-message', authorId: 'member' } })
    expect(prisma.directConversationMember.findMany).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenCalledTimes(1)
    expect(ns.adapter.rooms.get(room)).toEqual(new Set(['first', 'second']))
    expect(first).not.toHaveBeenCalled()
    expect(outside).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  // ── getFriendUserIds Redis cache ─────────────────────────────────────────────

  describe('getFriendUserIds', () => {
    const userId = 'u1'
    const friendIds = ['u2', 'u3']

    it('fetches from DB and caches on cache miss', async () => {
      redis.client.get.mockResolvedValue(null)
      prisma.friendship.findMany.mockResolvedValue([
        { requesterId: userId, addresseeId: 'u2' },
        { requesterId: 'u3', addresseeId: userId }
      ])

      const result = await gateway.getFriendUserIds(userId)

      expect(result).toEqual(['u2', 'u3'])
      expect(prisma.friendship.findMany).toHaveBeenCalledTimes(1)
      expect(redis.client.setex).toHaveBeenCalledWith(`friends:${userId}`, 60, JSON.stringify(['u2', 'u3']))
    })

    it('returns cached value without querying DB', async () => {
      redis.client.get.mockResolvedValue(JSON.stringify(friendIds))

      const result = await gateway.getFriendUserIds(userId)

      expect(result).toEqual(friendIds)
      expect(prisma.friendship.findMany).not.toHaveBeenCalled()
    })

    it('second call uses cache, not DB', async () => {
      // First call: miss
      redis.client.get.mockResolvedValueOnce(null)
      prisma.friendship.findMany.mockResolvedValue([{ requesterId: userId, addresseeId: 'u2' }])
      // Subsequent: simulate cache populated (setex was called)
      redis.client.get.mockResolvedValue(JSON.stringify(['u2']))

      await gateway.getFriendUserIds(userId)
      await gateway.getFriendUserIds(userId)

      expect(prisma.friendship.findMany).toHaveBeenCalledTimes(1)
    })
  })

  // ── invalidateFriendCache ─────────────────────────────────────────────────────

  describe('invalidateFriendCache', () => {
    it('deletes cache entries for both users', () => {
      gateway.invalidateFriendCache('u1', 'u2')
      expect(redis.client.del).toHaveBeenCalledWith('friends:u1', 'friends:u2')
    })
  })

  // ── checkAfkParticipants channel pre-load ─────────────────────────────────────

  describe('checkAfkParticipants (via internal state)', () => {
    it('queries channel table once for all voice channels (N+1 regression)', async () => {
      // Simulate 3 voice channels with 1 participant each
      const channels = ['ch-1', 'ch-2', 'ch-3']
      for (const chId of channels) {
        const participantMap = new Map([['socket-a', { userId: 'u1', username: 'alice' }]])
        // bracket access reaches the private maps
        gateway['voiceParticipants'].set(chId, participantMap)
        gateway['voiceActivity'].set('socket-a', Date.now() - 9999999) // very idle
      }

      prisma.channel.findMany.mockResolvedValue([
        { id: 'ch-1', serverId: 's1' },
        { id: 'ch-2', serverId: 's1' },
        { id: 'ch-3', serverId: 's1' }
      ])
      prisma.server.findUnique.mockResolvedValue({ afkChannelId: null, afkTimeout: 300 })

      await gateway['checkAfkParticipants']()

      // channel lookup must be ONE findMany, not N findUnique calls
      expect(prisma.channel.findMany).toHaveBeenCalledTimes(1)
      expect(prisma.channel.findUnique).not.toHaveBeenCalled()
    })
  })

  describe('reaction toggle', () => {
    it('uses the service decision and still emits an added reaction', async () => {
      const emit = jest.fn()
      gateway.server = { to: () => ({ emit }) } as never
      deps.messages.toggleReaction = jest.fn().mockResolvedValue({
        action: 'added',
        channelId: 'ch-1',
        directConversationId: null,
        isCustom: false
      })
      const result = await gateway.onReactionToggle(
        { data: { user: { id: 'user-1' } } } as never,
        { messageId: 'msg-1', emoji: '👍' }
      )
      expect(deps.messages.toggleReaction).toHaveBeenCalledTimes(1)
      expect(prisma.message.findUnique).not.toHaveBeenCalled()
      expect(prisma.channel.findUnique).not.toHaveBeenCalled()
      expect(result).toEqual({ ok: true, action: 'added' })
      expect(emit).toHaveBeenCalledWith('reaction:add', expect.objectContaining({ messageId: 'msg-1', emoji: '👍' }))
    })

    it('returns the authorization error without emitting', async () => {
      deps.messages.toggleReaction = jest.fn().mockRejectedValue(new ForbiddenException('This channel is archived'))
      const result = await gateway.onReactionToggle(
        { data: { user: { id: 'user-1' } } } as never,
        { messageId: 'msg-1', emoji: '👍' }
      )
      expect(result).toEqual({ ok: false, error: 'This channel is archived' })
    })
  })
})
