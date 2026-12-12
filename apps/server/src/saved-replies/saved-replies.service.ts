import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Permission } from '@chat/shared'
import { Prisma } from '../prisma-client'
import { PrismaService } from '../prisma/prisma.service'
import { RolesService } from '../roles/roles.service'

const MAX_REPLIES = 20

@Injectable()
export class SavedRepliesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RolesService
  ) {}

  async list(serverId: string, userId: string) {
    await this.roles.requirePermission(serverId, userId, Permission.SEND_MESSAGES)
    return this.prisma.savedReply.findMany({
      where: { serverId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, body: true }
    })
  }

  async create(serverId: string, userId: string, name: string, body: string) {
    await this.roles.requirePermission(serverId, userId, Permission.MANAGE_SERVER)
    const count = await this.prisma.savedReply.count({ where: { serverId } })
    if (count >= MAX_REPLIES) throw new BadRequestException('This server already has 20 saved replies')
    try {
      return await this.prisma.savedReply.create({
        data: { serverId, name, body },
        select: { id: true, name: true, body: true }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A saved reply with that name already exists')
      }
      throw error
    }
  }

  async update(serverId: string, userId: string, id: string, data: { name?: string; body?: string }) {
    await this.roles.requirePermission(serverId, userId, Permission.MANAGE_SERVER)
    if (data.name === undefined && data.body === undefined) {
      throw new BadRequestException('No saved reply fields provided')
    }
    const existing = await this.prisma.savedReply.findFirst({ where: { id, serverId } })
    if (!existing) throw new NotFoundException('Saved reply not found')
    try {
      return await this.prisma.savedReply.update({
        where: { id },
        data,
        select: { id: true, name: true, body: true }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A saved reply with that name already exists')
      }
      throw error
    }
  }

  async remove(serverId: string, userId: string, id: string) {
    await this.roles.requirePermission(serverId, userId, Permission.MANAGE_SERVER)
    const existing = await this.prisma.savedReply.findFirst({ where: { id, serverId } })
    if (!existing) throw new NotFoundException('Saved reply not found')
    await this.prisma.savedReply.delete({ where: { id } })
  }
}
