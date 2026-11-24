import { Injectable } from '@nestjs/common'
import { hasPermission, Permission, resolveMentionIdentity } from '@chat/shared'
import { InAppNotificationsService } from '../in-app-notifications/in-app-notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'
import { preserveThreadReadBaselines } from './thread-read-baseline'

@Injectable()
export class ReadStateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RolesService,
    private readonly inApp: InAppNotificationsService,
  ) {}

  private async getChannelReadStates(userId: string) {
    const candidates = await this.prisma.channel.findMany({
      where: { type: { in: ['text', 'forum'] }, server: { members: { some: { userId } } } },
      select: { id: true, serverId: true }
    })
    const serverIds = [...new Set(candidates.map(channel => channel.serverId))]
    const visible = await this.roles.getVisibleChannelIdsForServers(userId, serverIds, candidates)
    const visibleIds = [...visible.values()].flat()
    if (!visibleIds.length) return []

    return this.prisma.$queryRaw<
      {
        channel_id: string
        last_read_at: Date
        mention_count: number
        server_id: string
        unread_count: bigint
        first_unread_message_id: string | null
      }[]
    >`
      SELECT c.id AS channel_id,
        COALESCE(crs.last_read_at, sm.joined_at) AS last_read_at,
        COALESCE(crs.mention_count, 0) AS mention_count, c.server_id,
        unread.unread_count, unread.first_unread_message_id
      FROM channels c
      JOIN server_members sm ON sm.server_id = c.server_id AND sm.user_id = ${userId}
      LEFT JOIN channel_read_states crs ON crs.channel_id = c.id AND crs.user_id = ${userId}
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS unread_count,
          (array_agg(page.id ORDER BY page.created_at, page.id))[1] AS first_unread_message_id
        FROM (
          SELECT m.id, m.created_at FROM messages m
          WHERE m.channel_id = c.id
            AND m.created_at > COALESCE(crs.last_read_at, sm.joined_at)
            AND m.deleted = false AND m.author_id != ${userId}
            AND m.thread_parent_id IS NULL
          ORDER BY m.created_at, m.id LIMIT 100
        ) page
      ) unread
      WHERE c.id = ANY(${visibleIds}::text[]) AND c.type IN ('text', 'forum')
    `
  }

  async getAllForUser(userId: string) {
    const [channelRows, dmRows] = await Promise.all([
      this.getChannelReadStates(userId),
      this.prisma.$queryRaw<
        {
          conversation_id: string
          marked_unread: boolean
          last_read_at: Date
          mention_count: number
          unread_count: bigint
          first_unread_message_id: string | null
        }[]
      >`
        SELECT dcm.conversation_id, dcm.marked_unread,
          COALESCE(drs.last_read_at, dcm.joined_at) AS last_read_at,
          COALESCE(drs.mention_count, 0) AS mention_count,
          unread.unread_count, unread.first_unread_message_id
        FROM direct_conversation_members dcm
        LEFT JOIN dm_read_states drs
          ON drs.conversation_id = dcm.conversation_id AND drs.user_id = ${userId}
        CROSS JOIN LATERAL (
          SELECT COUNT(*) AS unread_count,
            (array_agg(page.id ORDER BY page.created_at, page.id))[1] AS first_unread_message_id
          FROM (
            SELECT m.id, m.created_at FROM messages m
            WHERE m.direct_conversation_id = dcm.conversation_id
              AND m.created_at > COALESCE(drs.last_read_at, dcm.joined_at)
              AND m.deleted = false AND m.author_id != ${userId}
            ORDER BY m.created_at, m.id LIMIT 100
          ) page
        ) unread
        WHERE dcm.user_id = ${userId} AND dcm.closed_at IS NULL
      `
    ])

    const channels = channelRows.map((r) => ({
      channelId: r.channel_id,
      lastReadAt: r.last_read_at.toISOString(),
      mentionCount: Number(r.mention_count),
      serverId: r.server_id,
      unreadCount: Number(r.unread_count),
      firstUnreadMessageId: r.first_unread_message_id
    }))

    const dms = dmRows.map((r) => ({
      conversationId: r.conversation_id,
      lastReadAt: r.last_read_at.toISOString(),
      mentionCount: Number(r.mention_count),
      unreadCount: Math.max(Number(r.unread_count), r.marked_unread ? 1 : 0),
      firstUnreadMessageId: r.first_unread_message_id
    }))

    return { channels, dms }
  }

  async ackServer(userId: string, serverId: string) {
    const now = new Date()
    const permMap = await this.roles.getAllChannelPermissions(serverId, userId)
    const visibleIds = Object.entries(permMap)
      .filter(([, perms]) => hasPermission(perms, Permission.VIEW_CHANNEL))
      .map(([chId]) => chId)
    if (visibleIds.length > 0) {
      await this.prisma.$executeRaw`
      INSERT INTO channel_read_states (user_id, channel_id, last_read_at, mention_count)
      SELECT ${userId}, unnest(${visibleIds}::text[]), ${now}, 0
      ON CONFLICT (user_id, channel_id) DO UPDATE
        SET last_read_at = GREATEST(channel_read_states.last_read_at, EXCLUDED.last_read_at)
      `
      await this.ackThreads(userId, visibleIds, now)
    }
    await this.inApp.markServerChannelsRead(userId, visibleIds, serverId, now)
  }

  async ackChannel(userId: string, channelId: string) {
    const now = new Date()
    await preserveThreadReadBaselines(this.prisma, userId, channelId, now)
    await this.prisma.channelReadState.upsert({
      where: { userId_channelId: { userId, channelId } },
      update: { lastReadAt: now, mentionCount: 0 },
      create: { userId, channelId, lastReadAt: now, mentionCount: 0 }
    })
    await this.inApp.markChannelRead(userId, channelId, now)
  }

  private async ackThreads(userId: string, channelIds: string[], at: Date) {
    await this.prisma.$executeRaw`
      INSERT INTO inbox_thread_read_states (user_id, thread_parent_id, last_read_at)
      SELECT ${userId}, m.id, ${at} FROM messages m
      WHERE m.channel_id = ANY(${channelIds}::text[])
        AND m.thread_parent_id IS NULL AND EXISTS (
          SELECT 1 FROM messages reply WHERE reply.thread_parent_id = m.id
        )
      ORDER BY m.id
      ON CONFLICT (user_id, thread_parent_id) DO UPDATE
        SET last_read_at = GREATEST(inbox_thread_read_states.last_read_at, EXCLUDED.last_read_at)
    `
  }

  async ackDm(userId: string, conversationId: string) {
    const now = new Date()
    await this.prisma.directConversationMember.updateMany({
      where: { userId, conversationId },
      data: { markedUnread: false }
    })
    await this.prisma.dmReadState.upsert({
      where: { userId_conversationId: { userId, conversationId } },
      update: { lastReadAt: now, mentionCount: 0 },
      create: {
        userId,
        conversationId,
        lastReadAt: now,
        mentionCount: 0
      }
    })
    await this.inApp.markDmRead(userId, conversationId, now)
    return now
  }

  async markDmUnread(userId: string, conversationId: string) {
    await this.prisma.directConversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { markedUnread: true, closedAt: null }
    })
  }

  async incrementMention(channelId: string, userIds: string[]) {
    if (userIds.length === 0) return
    const uniqueIds = [...new Set(userIds)]
    await this.prisma.$executeRaw`
      INSERT INTO channel_read_states (user_id, channel_id, last_read_at, mention_count)
      SELECT user_id, ${channelId}, ${new Date(0)}, 1
      FROM unnest(${uniqueIds}::text[]) AS recipients(user_id)
      ORDER BY user_id
      ON CONFLICT (user_id, channel_id) DO UPDATE
        SET mention_count = channel_read_states.mention_count + 1
    `
  }

  async incrementDmMention(conversationId: string, userIds: string[]) {
    if (userIds.length === 0) return
    const uniqueIds = [...new Set(userIds)]
    await this.prisma.$executeRaw`
      INSERT INTO dm_read_states (user_id, conversation_id, last_read_at, mention_count)
      SELECT user_id, ${conversationId}, ${new Date(0)}, 1
      FROM unnest(${uniqueIds}::text[]) AS recipients(user_id)
      ORDER BY user_id
      ON CONFLICT (user_id, conversation_id) DO UPDATE
        SET mention_count = dm_read_states.mention_count + 1
    `
  }

  /**
   * Parse @mentions from message content and return matching user IDs
   * that are members of the given server.
   *
   * Supports: @username, @DisplayName (single word), @"Display Name" (quoted, multi-word),
   * @everyone (all members), @here (online members only),
   * @RoleName / @"Role Name" (all members with that role; excludes the default @everyone role).
   * @everyone, @here, and @role are restricted to users with Mention Everyone or Administrator.
   */
  async resolveMentions(
    content: string,
    serverId: string,
    excludeUserId: string,
    presence?: string[] | (() => string[]),
    senderMentionPermissions?: bigint
  ): Promise<{ userIds: string[]; everyone: boolean; here: boolean }> {
    const mentions = new Set<string>()

    const quotedPattern = /(?<![\p{L}\p{N}_@])@(?:"([^"\r\n]+)"|([\p{L}\p{N}_-]+))/gu
    let match: RegExpExecArray | null
    while ((match = quotedPattern.exec(content)) !== null) {
      mentions.add((match[1] ?? match[2]).trim().toLowerCase())
    }

    const hasEveryone = mentions.has('everyone')
    const hasHere = mentions.has('here')
    mentions.delete('everyone')
    mentions.delete('here')

    if (mentions.size === 0 && !hasEveryone && !hasHere) {
      return { userIds: [], everyone: false, here: false }
    }

    const sender = senderMentionPermissions === undefined ? await this.prisma.serverMember.findUnique({
      where: { userId_serverId: { userId: excludeUserId, serverId } },
      select: { roles: { select: { role: { select: { permissions: true } } } } }
    }) : null
    const senderPerms = senderMentionPermissions ?? sender?.roles.reduce((acc, mr) => acc | mr.role.permissions, 0n) ?? 0n
    const MENTION_EVERYONE_FLAG = 1n << 7n
    const ADMINISTRATOR_FLAG = 1n << 11n
    const senderIsPrivileged = (senderPerms & ADMINISTRATOR_FLAG) !== 0n || (senderPerms & MENTION_EVERYONE_FLAG) !== 0n

    const resolvedEveryone = hasEveryone && senderIsPrivileged
    const resolvedHere = hasHere && senderIsPrivileged

    const onlineUserIds = resolvedHere && !resolvedEveryone
      ? (typeof presence === 'function' ? presence() : presence)
      : undefined
    const userIdSet = new Set<string>()
    const consumedTokens = new Set<string>()
    if (resolvedEveryone || (resolvedHere && onlineUserIds?.length)) {
      const onlineSet = onlineUserIds && new Set(onlineUserIds)
      const expanded = await this.prisma.serverMember.findMany({
        where: { serverId, NOT: { userId: excludeUserId }, ...(!resolvedEveryone ? { userId: { in: onlineUserIds } } : {}) },
        select: { userId: true }
      })
      for (const m of expanded) if (m.userId !== excludeUserId && (resolvedEveryone || onlineSet?.has(m.userId))) userIdSet.add(m.userId)
      if (resolvedEveryone) return { userIds: [...userIdSet], everyone: true, here: resolvedHere }
    }
    const tokens = [...mentions]
    const members = tokens.length ? await this.prisma.$queryRaw<{
      userId: string; username: string; displayName: string | null; serverName: string | null
    }[]>`
      SELECT sm.user_id AS "userId", u.username, u.display_name AS "displayName", sm.display_name AS "serverName"
      FROM server_members sm JOIN users u ON u.id = sm.user_id
      WHERE sm.server_id = ${serverId}
        AND (lower(u.username) = ANY(${tokens}::text[]) OR lower(btrim(u.display_name)) = ANY(${tokens}::text[])
          OR lower(btrim(sm.display_name)) = ANY(${tokens}::text[]))
    ` : []
    const identities = members.map((m) => ({
      userId: m.userId, username: m.username, displayName: m.serverName ?? m.displayName,
      globalDisplayName: m.serverName ? m.displayName : undefined
    }))
    for (const token of tokens) {
      const identity = resolveMentionIdentity(token, identities)
      if (identity && identity.userId !== excludeUserId) userIdSet.add(identity.userId)
      // An ambiguous nickname must not turn into a role-wide ping.
      if (identities.some((m) => [m.username, m.displayName, m.globalDisplayName].some((name) => name?.trim().toLowerCase() === token))) {
        consumedTokens.add(token)
      }
    }

    if (senderIsPrivileged && !resolvedEveryone && !resolvedHere) {
      const roleTokens = tokens.filter(token => !consumedTokens.has(token))
      if (roleTokens.length) {
        const roles = await this.prisma.role.findMany({
          where: { serverId, isDefault: false, OR: roleTokens.map(name => ({ name: { equals: name, mode: 'insensitive' } })) },
          select: { id: true }
        })
        if (roles.length) {
          const expanded = await this.prisma.serverMember.findMany({
            where: { serverId, NOT: { userId: excludeUserId }, roles: { some: { roleId: { in: roles.map(role => role.id) } } } },
            select: { userId: true }
          })
          for (const member of expanded) if (member.userId !== excludeUserId) userIdSet.add(member.userId)
        }
      }
    }

    return { userIds: Array.from(userIdSet), everyone: resolvedEveryone, here: resolvedHere }
  }
}
