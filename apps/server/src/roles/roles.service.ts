import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '../prisma-client'
import {
  DANGEROUS_PERMISSIONS,
  DEFAULT_EVERYONE_PERMISSIONS,
  DEFAULT_OWNER_PERMISSIONS,
  Permission,
  hasPermission,
  resolveMultiRoleChannelPermissions,
  resolveMultiRolePermissions,
} from '@chat/shared'
import { EventBusService } from '../events/event-bus.service'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventBusService,
  ) {}

  async createDefaultRoles(serverId: string, _ownerId: string): Promise<{ ownerRoleId: string; everyoneRoleId: string }> {
    const ownerRole = await this.prisma.role.create({
      data: {
        serverId,
        name: 'Owner',
        color: '#f59e0b',
        position: 100,
        permissions: DEFAULT_OWNER_PERMISSIONS,
        isDefault: false,
        isAdmin: true,
      },
    })

    const everyoneRole = await this.prisma.role.create({
      data: {
        serverId,
        name: '@everyone',
        color: '#99aab5',
        position: 0,
        permissions: DEFAULT_EVERYONE_PERMISSIONS,
        isDefault: true,
      },
    })

    return { ownerRoleId: ownerRole.id, everyoneRoleId: everyoneRole.id }
  }

  async getDefaultRoleId(serverId: string): Promise<string> {
    const role = await this.prisma.role.findFirst({
      where: { serverId, isDefault: true },
      select: { id: true },
    })
    if (!role) throw new NotFoundException('Default role not found for server')
    return role.id
  }

  async getRoles(serverId: string) {
    const roles = await this.prisma.role.findMany({
      where: { serverId },
      orderBy: { position: 'desc' },
    })
    return roles.map(this.mapToWire)
  }

  async createRole(serverId: string, actorId: string, data: { name: string; color?: string; permissions?: string }) {
    const actorPerms = await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)
    const isOwner = await this.isServerOwner(serverId, actorId)

    const requestedPerms = data.permissions ? BigInt(data.permissions) : DEFAULT_EVERYONE_PERMISSIONS

    if (!isOwner) {
      this.enforcePermissionCeiling(actorPerms, requestedPerms)
    }

    await this.prisma.role.updateMany({
      where: { serverId, isDefault: false, position: { gte: 1 } },
      data: { position: { increment: 1 } },
    })

    const role = await this.prisma.role.create({
      data: {
        serverId,
        name: data.name,
        color: data.color ?? null,
        position: 1,
        permissions: requestedPerms,
      },
    })

    const wire = this.mapToWire(role)
    this.events.emit('role:created', { serverId, role: wire })

    const allRoles = await this.prisma.role.findMany({
      where: { serverId },
      orderBy: { position: 'desc' },
    })
    this.events.emit('roles:reordered', { serverId, roles: allRoles.map((r) => this.mapToWire(r)) })

    return wire
  }

  async updateRole(
    serverId: string,
    roleId: string,
    actorId: string,
    data: { name?: string; color?: string | null; permissions?: string; position?: number; selfAssignable?: boolean; isAdmin?: boolean },
  ) {
    const actorPerms = await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)
    const isOwner = await this.isServerOwner(serverId, actorId)

    const role = await this.prisma.role.findFirst({ where: { id: roleId, serverId } })
    if (!role) throw new NotFoundException('Role not found')

    if (!isOwner) {
      const actorTopPos = await this.getActorTopPosition(serverId, actorId)
      if (role.position >= actorTopPos) {
        throw new ForbiddenException('Cannot edit a role at or above your own position')
      }
      if (data.position !== undefined && data.position >= actorTopPos) {
        throw new ForbiddenException('Cannot promote a role to or above your own position')
      }
    }

    await this.enforceOwnerRoleProtection(serverId, role, isOwner)

    if (data.permissions !== undefined && !isOwner) {
      this.enforcePermissionCeiling(actorPerms, BigInt(data.permissions))
    }

    const willBeSelfAssignable = data.selfAssignable !== undefined ? data.selfAssignable : role.selfAssignable
    const effectivePerms = data.permissions !== undefined ? BigInt(data.permissions) : role.permissions
    if (willBeSelfAssignable && (effectivePerms & DANGEROUS_PERMISSIONS)) {
      throw new BadRequestException('Cannot have dangerous permissions on a self-assignable role')
    }

    const updated = await this.prisma.role.update({
      where: { id: roleId },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.color !== undefined && { color: data.color }),
        ...(data.permissions !== undefined && { permissions: BigInt(data.permissions) }),
        ...(data.position !== undefined && { position: data.position }),
        ...(data.selfAssignable !== undefined && { selfAssignable: data.selfAssignable }),
        ...(data.isAdmin !== undefined && { isAdmin: data.isAdmin }),
      },
    })

    const wire = this.mapToWire(updated)
    this.events.emit('role:updated', { serverId, role: wire })
    return wire
  }

  async deleteRole(serverId: string, roleId: string, actorId: string) {
    const _actorPerms = await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)
    const isOwner = await this.isServerOwner(serverId, actorId)

    const role = await this.prisma.role.findFirst({ where: { id: roleId, serverId } })
    if (!role) throw new NotFoundException('Role not found')
    if (role.isDefault) throw new BadRequestException('Cannot delete the default role')

    if (!isOwner) {
      const actorTopPos = await this.getActorTopPosition(serverId, actorId)
      if (role.position >= actorTopPos) {
        throw new ForbiddenException('Cannot delete a role at or above your own position')
      }
    }

    await this.enforceOwnerRoleProtection(serverId, role, isOwner)

    const affectedMembers = await this.prisma.serverMemberRole.findMany({
      where: { serverId, roleId },
      select: { userId: true },
    })

    await this.prisma.$transaction([
      this.prisma.serverMemberRole.deleteMany({ where: { serverId, roleId } }),
      this.prisma.role.delete({ where: { id: roleId } }),
    ])

    this.events.emit('role:deleted', { serverId, roleId })

    const affectedUserIds = affectedMembers.map((m) => m.userId)
    if (affectedUserIds.length > 0) {
      const [allMemberRoles, everyoneRole] = await Promise.all([
        this.prisma.serverMemberRole.findMany({
          where: { serverId, userId: { in: affectedUserIds } },
          include: { role: true },
        }),
        this.prisma.role.findFirst({ where: { serverId, isDefault: true } }),
      ])

      const rolesByUser = new Map<string, typeof allMemberRoles>()
      for (const mr of allMemberRoles) {
        const list = rolesByUser.get(mr.userId) ?? []
        list.push(mr)
        rolesByUser.set(mr.userId, list)
      }

      for (const m of affectedMembers) {
        const memberRolesRaw = rolesByUser.get(m.userId) ?? []
        const roles = memberRolesRaw.map((mr) => this.mapToWire(mr.role))
        if (everyoneRole && !roles.some((r) => r.id === everyoneRole.id)) {
          roles.push(this.mapToWire(everyoneRole))
        }
        this.events.emit('member:updated', {
          serverId,
          userId: m.userId,
          roleIds: roles.map((r) => r.id),
          roles,
        })
      }
    }
  }

  async reorderRoles(serverId: string, actorId: string, roleIds: string[]) {
    await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)
    const isOwner = await this.isServerOwner(serverId, actorId)

    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds }, serverId },
      select: { id: true, position: true, isDefault: true },
    })
    if (roles.length !== roleIds.length) {
      throw new BadRequestException('Some role IDs do not belong to this server')
    }

    const ownerRoleId = await this.getOwnerRoleId(serverId)

    if (!isOwner) {
      const actorTopPos = await this.getActorTopPosition(serverId, actorId)
      const posMap = new Map(roles.map((r) => [r.id, r]))
      for (const id of roleIds) {
        const role = posMap.get(id)!
        if (role.position >= actorTopPos) {
          throw new ForbiddenException('Cannot reorder roles at or above your own position')
        }
        if (role.id === ownerRoleId) {
          throw new ForbiddenException('Cannot reorder the Owner role')
        }
      }
    }

    // `server_roles.id` is a text column (String @id, no @db.Uuid), so the VALUES
    // ids must be cast to text — casting to ::uuid triggers `operator does not
    // exist: text = uuid` on Postgres.
    const values = roleIds.map((id, i) =>
      Prisma.sql`(${id}::text, ${roleIds.length - i}::int)`
    )
    await this.prisma.$executeRaw(
      Prisma.sql`
        UPDATE server_roles AS sr
        SET "position" = v.pos
        FROM (VALUES ${Prisma.join(values)}) AS v(id_val, pos)
        WHERE sr.id = v.id_val
      `
    )

    const updatedRoles = await this.getRoles(serverId)
    this.events.emit('roles:reordered', { serverId, roles: updatedRoles })
  }

  async getMemberPermissions(serverId: string, userId: string): Promise<bigint> {
    const { perms } = await this.getMemberPermissionsWithRoleIds(serverId, userId)
    return perms
  }

  private async getMemberPermissionsWithRoleIds(
    serverId: string,
    userId: string,
  ): Promise<{ perms: bigint; roleIds: string[] }> {
    const server = await this.prisma.server.findUnique({
      where: { id: serverId },
      select: { ownerId: true },
    })
    if (!server) throw new NotFoundException('Server not found')
    if (server.ownerId === userId) return { perms: DEFAULT_OWNER_PERMISSIONS, roleIds: [] }

    const [member, everyoneRole] = await Promise.all([
      this.prisma.serverMember.findUnique({
        where: { userId_serverId: { userId, serverId } },
        select: {
          roles: {
            select: { roleId: true, role: { select: { permissions: true } } },
          },
        },
      }),
      this.prisma.role.findFirst({
        where: { serverId, isDefault: true },
        select: { id: true, permissions: true },
      }),
    ])
    if (!member) throw new ForbiddenException('You are not a member of this server')

    const rolePermsList = member.roles.map((mr) => ({ permissions: mr.role.permissions }))
    if (everyoneRole) rolePermsList.push({ permissions: everyoneRole.permissions })

    const roleIds = member.roles.map((mr) => mr.roleId)
    if (everyoneRole) roleIds.push(everyoneRole.id)

    return { perms: resolveMultiRolePermissions(rolePermsList), roleIds }
  }

  async getChannelPermissions(serverId: string, channelId: string, userId: string): Promise<bigint> {
    const { perms: rolePerms, roleIds } = await this.getMemberPermissionsWithRoleIds(serverId, userId)
    if (hasPermission(rolePerms, Permission.ADMINISTRATOR)) return DEFAULT_OWNER_PERMISSIONS

    const overrides = await this.prisma.channelPermissionOverride.findMany({
      where: { channelId, roleId: { in: roleIds } },
    })

    if (overrides.length === 0) return rolePerms
    return resolveMultiRoleChannelPermissions(
      rolePerms,
      overrides.map((o) => ({ allow: o.allow, deny: o.deny })),
    )
  }

  /** One membership read and one override read for every channel on a server. */
  async getChannelPermissionsForChannels(
    serverId: string,
    userId: string,
    channelIds: string[]
  ): Promise<Map<string, bigint>> {
    const unique = [...new Set(channelIds)]
    const result = new Map<string, bigint>()
    if (unique.length === 0) return result
    const { perms: rolePerms, roleIds } = await this.getMemberPermissionsWithRoleIds(serverId, userId)
    if (hasPermission(rolePerms, Permission.ADMINISTRATOR)) {
      for (const channelId of unique) result.set(channelId, DEFAULT_OWNER_PERMISSIONS)
      return result
    }
    const overrides = await this.prisma.channelPermissionOverride.findMany({
      where: { channelId: { in: unique }, roleId: { in: roleIds } }
    })
    const byChannel = new Map<string, { allow: bigint; deny: bigint }[]>()
    for (const override of overrides) {
      const list = byChannel.get(override.channelId) ?? []
      list.push({ allow: override.allow, deny: override.deny })
      byChannel.set(override.channelId, list)
    }
    for (const channelId of unique) {
      const channelOverrides = byChannel.get(channelId) ?? []
      result.set(
        channelId,
        channelOverrides.length === 0
          ? rolePerms
          : resolveMultiRoleChannelPermissions(rolePerms, channelOverrides)
      )
    }
    return result
  }

  async getChannelPermissionsForUsers(
    serverId: string,
    channelId: string,
    userIds: string[],
  ): Promise<Map<string, bigint>> {
    const uniqueIds = [...new Set(userIds)]
    const result = new Map<string, bigint>()
    if (uniqueIds.length === 0) return result

    const [server, members, everyoneRole] = await Promise.all([
      this.prisma.server.findUnique({ where: { id: serverId }, select: { ownerId: true } }),
      this.prisma.serverMember.findMany({
        where: { serverId, userId: { in: uniqueIds } },
        select: {
          userId: true,
          roles: { select: { roleId: true, role: { select: { permissions: true } } } },
        },
      }),
      this.prisma.role.findFirst({
        where: { serverId, isDefault: true },
        select: { id: true, permissions: true },
      }),
    ])
    if (!server) throw new NotFoundException('Server not found')

    const roleIds = new Set(members.flatMap((member) => member.roles.map((mr) => mr.roleId)))
    if (everyoneRole) roleIds.add(everyoneRole.id)
    const overrides = await this.prisma.channelPermissionOverride.findMany({
      where: { channelId, roleId: { in: [...roleIds] } },
      select: { roleId: true, allow: true, deny: true },
    })
    const overridesByRole = new Map(overrides.map((override) => [override.roleId, override]))
    const memberByUser = new Map(members.map((member) => [member.userId, member]))

    for (const userId of uniqueIds) {
      if (userId === server.ownerId) {
        result.set(userId, DEFAULT_OWNER_PERMISSIONS)
        continue
      }
      const member = memberByUser.get(userId)
      if (!member) continue
      const roles = member.roles.map((mr) => ({ permissions: mr.role.permissions }))
      if (everyoneRole) roles.push({ permissions: everyoneRole.permissions })
      const perms = resolveMultiRolePermissions(roles)
      if (hasPermission(perms, Permission.ADMINISTRATOR)) {
        result.set(userId, DEFAULT_OWNER_PERMISSIONS)
        continue
      }
      const memberRoleIds = new Set(member.roles.map((mr) => mr.roleId))
      if (everyoneRole) memberRoleIds.add(everyoneRole.id)
      const channelOverrides = [...memberRoleIds].flatMap((roleId) => {
        const override = overridesByRole.get(roleId)
        return override ? [override] : []
      })
      result.set(userId, resolveMultiRoleChannelPermissions(perms, channelOverrides))
    }
    return result
  }

  async getAllChannelPermissions(
    serverId: string,
    userId: string,
    serverChannels?: readonly { id: string }[],
  ): Promise<Record<string, bigint>> {
    const [{ perms: rolePerms, roleIds }, channels] = await Promise.all([
      this.getMemberPermissionsWithRoleIds(serverId, userId),
      serverChannels ?? this.prisma.channel.findMany({ where: { serverId }, select: { id: true } }),
    ])

    if (channels.length === 0) return {}

    if (hasPermission(rolePerms, Permission.ADMINISTRATOR)) {
      const map: Record<string, bigint> = {}
      for (const ch of channels) map[ch.id] = DEFAULT_OWNER_PERMISSIONS
      return map
    }

    const overrides = await this.prisma.channelPermissionOverride.findMany({
      where: { roleId: { in: roleIds }, channelId: { in: channels.map((c) => c.id) } },
    })

    const overridesByChannel = new Map<string, { allow: bigint; deny: bigint }[]>()
    for (const o of overrides) {
      const list = overridesByChannel.get(o.channelId) ?? []
      list.push({ allow: o.allow, deny: o.deny })
      overridesByChannel.set(o.channelId, list)
    }

    const map: Record<string, bigint> = {}
    for (const ch of channels) {
      const channelOverrides = overridesByChannel.get(ch.id)
      map[ch.id] = channelOverrides
        ? resolveMultiRoleChannelPermissions(rolePerms, channelOverrides)
        : rolePerms
    }
    return map
  }

  /**
   * Resolves VIEW_CHANNEL-visible channel ids for many servers in a small number of queries
   * (used on WebSocket connect instead of N × getAllChannelPermissions).
   */
  async getVisibleChannelIdsForServers(
    userId: string,
    serverIds: string[],
    knownChannels?: { id: string; serverId: string }[]
  ): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>()
    const unique = [...new Set(serverIds)]
    if (unique.length === 0) return out

    const VIEW = Permission.VIEW_CHANNEL

    const [servers, channels, members, everyoneRoles] = await Promise.all([
      this.prisma.server.findMany({
        where: { id: { in: unique } },
        select: { id: true, ownerId: true },
      }),
      knownChannels ?? this.prisma.channel.findMany({
        where: { serverId: { in: unique } },
        select: { id: true, serverId: true },
      }),
      this.prisma.serverMember.findMany({
        where: { userId, serverId: { in: unique } },
        select: {
          serverId: true,
          roles: {
            select: { roleId: true, role: { select: { permissions: true } } },
          },
        },
      }),
      this.prisma.role.findMany({
        where: { serverId: { in: unique }, isDefault: true },
        select: { id: true, serverId: true, permissions: true },
      }),
    ])
    const ownerByServer = new Map(servers.map((s) => [s.id, s.ownerId]))

    const channelsByServer = new Map<string, string[]>()
    for (const sid of unique) channelsByServer.set(sid, [])
    for (const ch of channels) {
      channelsByServer.get(ch.serverId)?.push(ch.id)
    }

    const memberByServer = new Map(members.map((m) => [m.serverId, m]))

    const everyoneByServer = new Map(everyoneRoles.map((r) => [r.serverId, r]))

    type OverrideRow = { channelId: string; roleId: string; allow: bigint; deny: bigint }
    const needsOverrides: {
      serverId: string
      channelIds: string[]
      rolePerms: bigint
      roleIds: string[]
    }[] = []

    for (const sid of unique) {
      const channelIds = channelsByServer.get(sid) ?? []
      if (channelIds.length === 0) {
        out.set(sid, [])
        continue
      }
      if (ownerByServer.get(sid) === userId) {
        out.set(sid, [...channelIds])
        continue
      }
      const member = memberByServer.get(sid)
      if (!member) {
        out.set(sid, [])
        continue
      }
      const everyoneRole = everyoneByServer.get(sid)
      const rolePermsList = member.roles.map((mr) => ({ permissions: mr.role.permissions }))
      if (everyoneRole) rolePermsList.push({ permissions: everyoneRole.permissions })
      const rolePerms = resolveMultiRolePermissions(rolePermsList)

      if (hasPermission(rolePerms, Permission.ADMINISTRATOR)) {
        out.set(sid, [...channelIds])
        continue
      }

      const roleIds = [...member.roles.map((mr) => mr.roleId)]
      if (everyoneRole) roleIds.push(everyoneRole.id)
      needsOverrides.push({ serverId: sid, channelIds, rolePerms, roleIds })
    }

    if (needsOverrides.length === 0) {
      return out
    }

    const allChannelIds = [...new Set(needsOverrides.flatMap((n) => n.channelIds))]
    const allRoleIds = [...new Set(needsOverrides.flatMap((n) => n.roleIds))]

    const overrideRows = await this.prisma.channelPermissionOverride.findMany({
      where: { channelId: { in: allChannelIds }, roleId: { in: allRoleIds } },
      select: { channelId: true, roleId: true, allow: true, deny: true },
    })

    const byChannel = new Map<string, OverrideRow[]>()
    for (const o of overrideRows) {
      const list = byChannel.get(o.channelId) ?? []
      list.push({ channelId: o.channelId, roleId: o.roleId, allow: o.allow, deny: o.deny })
      byChannel.set(o.channelId, list)
    }

    for (const { serverId, channelIds, rolePerms, roleIds } of needsOverrides) {
      const roleIdSet = new Set(roleIds)
      const visible: string[] = []
      for (const cid of channelIds) {
        const raw = byChannel.get(cid) ?? []
        const chOverrides = raw.filter((o) => roleIdSet.has(o.roleId))
        const effective =
          chOverrides.length > 0
            ? resolveMultiRoleChannelPermissions(
                rolePerms,
                chOverrides.map((o) => ({ allow: o.allow, deny: o.deny })),
              )
            : rolePerms
        if (hasPermission(effective, VIEW)) visible.push(cid)
      }
      out.set(serverId, visible)
    }

    return out
  }

  async requirePermission(serverId: string, userId: string, permission: bigint) {
    const perms = await this.getMemberPermissions(serverId, userId)
    if (!hasPermission(perms, permission)) {
      throw new ForbiddenException('Insufficient permissions')
    }
    return perms
  }

  async requireChannelPermission(serverId: string, channelId: string, userId: string, permission: bigint) {
    const perms = await this.getChannelPermissions(serverId, channelId, userId)
    if (!hasPermission(perms, permission)) {
      throw new ForbiddenException('Insufficient permissions')
    }
    return perms
  }

  async findChannelOrThrow(channelId: string) {
    const channel = await this.prisma.channel.findUnique({
      where: { id: channelId },
      select: { id: true, serverId: true },
    })
    if (!channel) throw new NotFoundException('Channel not found')
    return channel
  }

  async requireMembership(serverId: string, userId: string) {
    const server = await this.prisma.server.findUnique({ where: { id: serverId } })
    if (!server) throw new NotFoundException('Server not found')
    const membership = await this.prisma.serverMember.findUnique({
      where: { userId_serverId: { userId, serverId } },
    })
    if (!membership) throw new ForbiddenException('You are not a member of this server')
    return { server, membership }
  }

  async getChannelOverrides(channelId: string) {
    const overrides = await this.prisma.channelPermissionOverride.findMany({
      where: { channelId },
      include: { role: { select: { id: true, name: true } } },
    })
    return overrides.map((o) => ({
      id: o.id,
      channelId: o.channelId,
      roleId: o.roleId,
      allow: o.allow.toString(),
      deny: o.deny.toString(),
      roleName: o.role.name,
    }))
  }

  async upsertChannelOverride(
    serverId: string,
    channelId: string,
    roleId: string,
    actorId: string,
    allow: string,
    deny: string,
  ) {
    await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)

    const channel = await this.prisma.channel.findFirst({ where: { id: channelId, serverId } })
    if (!channel) throw new NotFoundException('Channel not found')

    const role = await this.prisma.role.findFirst({ where: { id: roleId, serverId } })
    if (!role) throw new NotFoundException('Role not found')

    const override = await this.prisma.channelPermissionOverride.upsert({
      where: { channelId_roleId: { channelId, roleId } },
      create: { channelId, roleId, allow: BigInt(allow), deny: BigInt(deny) },
      update: { allow: BigInt(allow), deny: BigInt(deny) },
    })

    this.events.emit('channel:permissions:updated', { serverId, channelId, roleId })

    return {
      id: override.id,
      channelId: override.channelId,
      roleId: override.roleId,
      allow: override.allow.toString(),
      deny: override.deny.toString(),
    }
  }

  async deleteChannelOverride(serverId: string, channelId: string, roleId: string, actorId: string) {
    await this.requirePermission(serverId, actorId, Permission.MANAGE_ROLES)

    await this.prisma.channelPermissionOverride.deleteMany({
      where: { channelId, roleId },
    })

    this.events.emit('channel:permissions:updated', { serverId, channelId, roleId })
  }

  async loadMemberRolesWire(serverId: string, userId: string) {
    const [memberRoles, everyoneRole] = await Promise.all([
      this.prisma.serverMemberRole.findMany({
        where: { userId, serverId },
        include: { role: true },
      }),
      this.prisma.role.findFirst({ where: { serverId, isDefault: true } }),
    ])
    const roles = memberRoles.map((mr) => this.mapToWire(mr.role))
    if (everyoneRole && !roles.some((r) => r.id === everyoneRole.id)) {
      roles.push(this.mapToWire(everyoneRole))
    }
    return roles
  }

  mapToWire(role: { id: string; serverId: string; name: string; color: string | null; position: number; permissions: bigint; isDefault: boolean; selfAssignable: boolean; isAdmin: boolean; createdAt: Date }) {
    return {
      id: role.id,
      serverId: role.serverId,
      name: role.name,
      color: role.color,
      position: role.position,
      permissions: role.permissions.toString(),
      isDefault: role.isDefault,
      selfAssignable: role.selfAssignable,
      isAdmin: role.isAdmin,
      createdAt: role.createdAt.toISOString(),
    }
  }

  private async getMemberRoleIds(serverId: string, userId: string): Promise<string[]> {
    const memberRoles = await this.prisma.serverMemberRole.findMany({
      where: { userId, serverId },
      select: { roleId: true },
    })
    const ids = memberRoles.map((mr) => mr.roleId)
    const everyoneRole = await this.prisma.role.findFirst({
      where: { serverId, isDefault: true },
      select: { id: true },
    })
    if (everyoneRole) ids.push(everyoneRole.id)
    return ids
  }

  private async isServerOwner(serverId: string, userId: string): Promise<boolean> {
    const server = await this.prisma.server.findUnique({
      where: { id: serverId },
      select: { ownerId: true },
    })
    return server?.ownerId === userId
  }

  async getActorTopPosition(serverId: string, actorId: string): Promise<number> {
    const memberRoles = await this.prisma.serverMemberRole.findMany({
      where: { userId: actorId, serverId },
      include: { role: { select: { position: true } } },
    })
    if (memberRoles.length === 0) return 0
    return Math.max(...memberRoles.map((mr) => mr.role.position))
  }

  private enforcePermissionCeiling(actorPerms: bigint, requestedPerms: bigint) {
    if (hasPermission(actorPerms, Permission.ADMINISTRATOR)) return
    const forbidden = requestedPerms & ~actorPerms
    if (forbidden) {
      throw new ForbiddenException('Cannot grant permissions you do not have')
    }
  }

  async getOwnerRoleId(serverId: string): Promise<string | null> {
    const server = await this.prisma.server.findUnique({
      where: { id: serverId },
      select: { ownerId: true },
    })
    if (!server) return null
    const ownerMemberRole = await this.prisma.serverMemberRole.findMany({
      where: { userId: server.ownerId, serverId },
      include: { role: { select: { id: true, position: true } } },
      orderBy: { role: { position: 'desc' } },
    })
    return ownerMemberRole.length > 0 ? ownerMemberRole[0].roleId : null
  }

  private async enforceOwnerRoleProtection(
    serverId: string,
    role: { id: string; position: number; isDefault: boolean },
    isOwner: boolean,
  ) {
    const ownerRoleId = await this.getOwnerRoleId(serverId)
    if (ownerRoleId === role.id && !isOwner) {
      throw new ForbiddenException('Only the server owner can modify the Owner role')
    }
  }
}
