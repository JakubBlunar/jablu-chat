import { ConfigService } from '@nestjs/config'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { InboxGroup } from '@chat/shared'
import { EventBusService } from '../events/event-bus.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { InboxService } from './inbox.service'

const joined = new Date('2026-01-01T00:00:00.000Z')

function sqlText(strings: TemplateStringsArray): string {
  return Array.from(strings).join(' ')
}

function arraysOf(values: unknown[]): unknown[][] {
  return values.filter((value): value is unknown[] => Array.isArray(value))
}

describe('inbox page bounds', () => {
  it('caps the message scan and member names at the conversations on the page', async () => {
    const calls: { sql: string; values: unknown[] }[] = []
    const dmFindMany = jest.fn(async (args: { where?: { id?: { in?: string[] } } }) => {
      if (args?.where?.id?.in) {
        return [{
          id: 'dm-new', groupName: null,
          members: [
            { userId: 'me', user: { username: 'me', displayName: 'Me' } },
            { userId: 'other', user: { username: 'ada', displayName: 'Ada' } }
          ]
        }]
      }
      return [
        { id: 'dm-new', groupName: null, readStates: [], members: [{ userId: 'me', muted: false, joinedAt: joined, markedUnread: false }] },
        { id: 'dm-old', groupName: null, readStates: [], members: [{ userId: 'me', muted: false, joinedAt: joined, markedUnread: false }] },
        { id: 'dm-marked', groupName: null, readStates: [], members: [{ userId: 'me', muted: false, joinedAt: joined, markedUnread: true }] },
        { id: 'dm-muted', groupName: null, readStates: [], members: [{ userId: 'me', muted: true, joinedAt: joined, markedUnread: false }] }
      ]
    })
    const prisma = {
      channel: { findMany: jest.fn(async () => [
        {
          id: 'ch-1', name: 'general', serverId: 'server-1',
          server: { name: 'Server', members: [{ joinedAt: joined, notifLevel: null }] },
          notifPreferences: [], readStates: []
        },
        {
          id: 'ch-muted', name: 'quiet', serverId: 'server-1',
          server: { name: 'Server', members: [{ joinedAt: joined, notifLevel: 'none' }] },
          notifPreferences: [], readStates: []
        }
      ]) },
      directConversation: { findMany: dmFindMany },
      message: { findMany: jest.fn(async () => ['msg-1', 'msg-2', 'msg-3'].map((id, index) => ({
        id, channelId: null, directConversationId: 'dm-new', threadParentId: null,
        deleted: false, authorId: 'other', content: 'Hi', title: null,
        createdAt: new Date(`2026-12-0${index + 1}T00:00:00.000Z`), webhookName: null,
        author: { displayName: 'Ada', username: 'ada' }, replyTo: null, threadParent: null
      }))) },
      $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = sqlText(strings)
        calls.push({ sql, values })
        if (sql.includes('ARRAY[]::text[]')) {
          return [
            { mode: 'dm', contextId: 'dm-new', unreadCount: 1n, latestAt: new Date('2026-12-02T00:00:00.000Z'), ids: [] },
            { mode: 'dm', contextId: 'dm-old', unreadCount: 1n, latestAt: new Date('2026-11-01T00:00:00.000Z'), ids: [] },
            { mode: 'dm', contextId: 'dm-marked', unreadCount: 1n, latestAt: new Date('2026-10-01T00:00:00.000Z'), ids: [] },
            { mode: 'channel', contextId: 'ch-1', unreadCount: 1n, latestAt: new Date('2026-09-01T00:00:00.000Z'), ids: [] }
          ]
        }
        if (sql.includes('array_agg')) {
          return [{
            mode: 'dm', contextId: 'dm-new', unreadCount: 7n,
            latestAt: new Date('2026-12-02T00:00:00.000Z'), ids: ['msg-1', 'msg-2', 'msg-3']
          }]
        }
        if (sql.includes('jsonb_build_object')) {
          const unreadJson = values.find((value) => typeof value === 'string' && value.includes('"contextId"'))
          const unread = JSON.parse(String(unreadJson)) as Array<{
            mode: 'channel' | 'dm'; contextId: string; unreadCount: number; latestAt: string; ids: string[] | null
          }>
          const groups = unread.map((row) => ({
            key: `${row.mode}:${row.contextId}:root`,
            mode: row.mode, contextId: row.contextId,
            serverId: row.mode === 'channel' ? 'server-1' : null,
            threadParentId: null, messageId: row.ids?.[0] ?? null,
            latestAt: new Date(row.latestAt).toISOString(), savedAt: null,
            unreadCount: row.unreadCount, mentionCount: 0, replyCount: 0,
            highlights: (row.ids ?? []).slice(0, 3).map((messageId) => ({ messageId, kind: 'message' }))
          })).sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.key.localeCompare(b.key))
          return [{ groups, counts: { unread: groups.length, mentions: 0, replies: 0, later: 0 } }]
        }
        return []
      })
    }
    const roles = { getVisibleChannelIdsForServers: jest.fn(async () => new Map([['server-1', ['ch-1', 'ch-muted']]])) }
    const inbox = new InboxService(prisma as never, roles as never, { emit: jest.fn() } as never)

    const page = await inbox.page('me', { view: 'unread', limit: '1' })

    const ranking = calls.find((call) => call.sql.includes('ARRAY[]::text[]'))
    const capped = calls.filter((call) => call.sql.includes('array_agg'))
    expect(ranking?.sql).toContain('marked_unread')
    expect(ranking?.sql).not.toContain('LIMIT 100')
    expect(arraysOf(ranking?.values ?? []).find((ids) => ids.includes('dm-old'))).toEqual(['dm-new', 'dm-old', 'dm-marked'])
    expect(arraysOf(ranking?.values ?? []).some((ids) => ids.includes('dm-muted') || ids.includes('ch-muted'))).toBe(false)
    expect(capped).toHaveLength(1)
    expect(arraysOf(capped[0].values).filter((ids) => ids.length > 0)).toEqual([['dm-new']])
    expect(dmFindMany).toHaveBeenCalledTimes(2)
    expect(dmFindMany.mock.calls[1][0].where?.id?.in).toEqual(['dm-new'])
    expect(page.counts.unread).toBe(4)
    expect(page.groups).toHaveLength(1)
    expect(page.groups[0]).toMatchObject({
      name: 'Ada', unreadCount: 7, target: { mode: 'dm', contextId: 'dm-new' }
    })
    expect(page.groups[0].highlights).toHaveLength(3)
    expect(page.nextCursor).toBeDefined()
  })
})

function localDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  try {
    const line = readFileSync(join(process.cwd(), '.env'), 'utf8')
      .split(/\r?\n/)
      .find((entry) => entry.startsWith('DATABASE_URL='))
    const value = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
    return value || undefined
  } catch {
    return undefined
  }
}

const databaseUrl = localDatabaseUrl()
const live = databaseUrl ? describe : describe.skip

live('inbox page on PostgreSQL', () => {
  let prisma: PrismaService
  let inbox: InboxService

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }))
    try {
      await prisma.onModuleInit()
      await prisma.$queryRaw`SELECT 1`
    } catch (error) {
      await prisma.onModuleDestroy().catch(() => undefined)
      throw new Error(
        `PostgreSQL is not reachable. Start it with docker compose -f docker-compose.dev.yml up -d postgres. ${(error as Error).message}`
      )
    }
    const events = new EventBusService()
    inbox = new InboxService(prisma, new RolesService(prisma, events), events)
  })

  afterAll(async () => {
    await prisma?.onModuleDestroy()
  })

  it('accepts an empty conversation list in the ranking query', async () => {
    const [pair, triple] = await Promise.all([
      prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM unnest(${[]}::text[], ${[]}::text[]) AS u(id, cutoff)`,
      prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM unnest(${[]}::text[], ${[]}::text[], ${[]}::text[]) AS u(id, cutoff, marked)`
    ])
    expect(Number(pair[0].n)).toBe(0)
    expect(Number(triple[0].n)).toBe(0)
  })

  it('returns the same first page as a full scan when more conversations exist than the page', async () => {
    const userId = randomUUID()
    const other = randomUUID()
    const serverId = randomUUID()
    const roomA = randomUUID()
    const roomB = randomUUID()
    const roomC = randomUUID()
    const mutedChannel = randomUUID()
    const markedId = randomUUID()
    const olderDm = randomUUID()
    const mutedDm = randomUUID()
    const early = new Date('2026-01-01T00:00:00.000Z')
    const markedAt = new Date('2026-12-10T12:00:00.000Z')
    const queries: { sql: string; values: unknown[] }[] = []
    const dmLookups: Array<{ where?: { id?: { in?: string[] } } }> = []
    const originalRaw = prisma.$queryRaw.bind(prisma)
    const originalDms = prisma.directConversation.findMany.bind(prisma.directConversation)
    prisma.$queryRaw = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push({ sql: sqlText(strings), values })
      return originalRaw(strings, ...values)
    }) as typeof prisma.$queryRaw
    prisma.directConversation.findMany = ((args: { where?: { id?: { in?: string[] } } }) => {
      dmLookups.push(args)
      return originalDms(args as never)
    }) as typeof prisma.directConversation.findMany

    try {
      await prisma.user.createMany({ data: [userId, other].map((id) => ({
        id, username: `inbox-${id}`, email: `${id}@example.invalid`, passwordHash: 'test-only',
        ...(id === other ? { displayName: 'Ada' } : {})
      })) })
      await prisma.server.create({ data: { id: serverId, ownerId: userId, name: 'Inbox page' } })
      await prisma.serverMember.create({ data: { serverId, userId, joinedAt: early } })
      await prisma.channel.createMany({ data: [
        { id: roomA, serverId, name: 'room-a' },
        { id: roomB, serverId, name: 'room-b' },
        { id: roomC, serverId, name: 'room-c' },
        { id: mutedChannel, serverId, name: 'room-muted' }
      ] })
      await prisma.channelNotifPref.create({ data: { userId, channelId: mutedChannel, level: 'none' } })
      await prisma.directConversation.createMany({ data: [markedId, olderDm, mutedDm].map((id) => ({ id })) })
      await prisma.directConversationMember.createMany({ data: [
        { conversationId: markedId, userId, joinedAt: markedAt, markedUnread: true },
        { conversationId: markedId, userId: other, joinedAt: markedAt },
        { conversationId: olderDm, userId, joinedAt: early },
        { conversationId: olderDm, userId: other, joinedAt: early },
        { conversationId: mutedDm, userId, joinedAt: early, muted: true },
        { conversationId: mutedDm, userId: other, joinedAt: early }
      ] })
      await prisma.message.createMany({ data: [
        ...[0, 1, 2].map((index) => ({
          channelId: roomA, authorId: other, content: `A ${index}`,
          createdAt: new Date(`2026-12-09T00:00:0${index}.000Z`)
        })),
        { channelId: roomB, authorId: other, content: 'B', createdAt: new Date('2026-12-08T00:00:00.000Z') },
        { channelId: roomC, authorId: other, content: 'C', createdAt: new Date('2026-12-07T00:00:00.000Z') },
        { channelId: mutedChannel, authorId: other, content: 'Muted', createdAt: new Date('2026-12-11T00:00:00.000Z') },
        { directConversationId: olderDm, authorId: other, content: 'Older', createdAt: new Date('2026-12-05T00:00:00.000Z') },
        { directConversationId: mutedDm, authorId: other, content: 'Muted dm', createdAt: new Date('2026-12-11T01:00:00.000Z') }
      ] })

      const page = await inbox.page(userId, { view: 'unread', limit: '2' })
      const ranking = queries.filter((query) => query.sql.includes('ARRAY[]::text[]'))
      const capped = queries.filter((query) => query.sql.includes('array_agg'))
      const rankedIds = arraysOf(ranking[0]?.values ?? []).flat()
      const cappedIds = arraysOf(capped[0]?.values ?? []).flat()
      const shownDms = page.groups.filter((group) => group.target.mode === 'dm').map((group) => group.target.contextId)
      prisma.$queryRaw = originalRaw
      prisma.directConversation.findMany = originalDms
      const collect = (inbox as unknown as {
        collect: (id: string, at: Date) => Promise<Record<'unread' | 'mentions' | 'replies' | 'later', InboxGroup[]>>
      }).collect.bind(inbox)
      const reference = await collect(userId, new Date(page.snapshotAt))
      const unreadIds = reference.unread.map((group) => group.target.contextId)

      expect(ranking).toHaveLength(1)
      expect(rankedIds).toEqual(expect.arrayContaining([roomA, markedId]))
      expect(rankedIds).toEqual(expect.not.arrayContaining([mutedChannel, mutedDm]))
      expect(capped).toHaveLength(1)
      expect(cappedIds).toEqual(expect.not.arrayContaining([mutedChannel, mutedDm, roomB, olderDm]))
      expect(dmLookups[0]?.where?.id?.in).toBeUndefined()
      expect(dmLookups[1]?.where?.id?.in).toEqual(shownDms)
      expect(shownDms.length).toBeGreaterThan(0)
      expect(shownDms.length).toBeLessThan(3)
      expect(reference.unread.length).toBeGreaterThan(2)
      expect(page.groups).toEqual(reference.unread.slice(0, 2))
      expect(page.counts).toEqual({
        unread: reference.unread.length, mentions: reference.mentions.length,
        replies: reference.replies.length, later: reference.later.length
      })
      expect(unreadIds).toContain(markedId)
      expect(unreadIds).toEqual(expect.not.arrayContaining([mutedChannel, mutedDm]))
      expect(page.groups[0]).toMatchObject({ name: 'Ada', unreadCount: 1, target: { contextId: markedId } })
      expect(page.groups[1]).toMatchObject({ name: 'room-a', serverName: 'Inbox page', unreadCount: 3 })
      expect(page.groups[1].highlights).toHaveLength(3)
    } finally {
      prisma.$queryRaw = originalRaw
      prisma.directConversation.findMany = originalDms
      await prisma.server.deleteMany({ where: { id: serverId } })
      await prisma.directConversation.deleteMany({ where: { id: { in: [markedId, olderDm, mutedDm] } } })
      await prisma.user.deleteMany({ where: { id: { in: [userId, other] } } })
    }
  }, 30_000)
})
