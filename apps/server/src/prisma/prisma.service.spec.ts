import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaService } from './prisma.service'
import { readDatabasePoolConfig } from './pool-config'

const dummyUrl = 'postgresql://invalid:invalid@127.0.0.1:1/none'

function localDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  try {
    const envPath = join(process.cwd(), '.env')
    const line = readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .find((entry) => entry.startsWith('DATABASE_URL='))
    const value = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
    return value || undefined
  } catch {
    return undefined
  }
}

describe('database pool config', () => {
  it('uses the 2-vCPU defaults', () => {
    expect(readDatabasePoolConfig({ get: () => undefined })).toEqual({
      max: 10,
      idleTimeoutMs: 10_000,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 10_000,
      longStatementTimeoutMs: 120_000
    })
  })

  it('rejects a pool maximum that is not a positive integer', () => {
    expect(() => new PrismaService(new ConfigService({ DATABASE_URL: dummyUrl, DATABASE_POOL_MAX: '0' }))).toThrow(
      /DATABASE_POOL_MAX/
    )
  })

  it('exposes the configured pool maximum', async () => {
    const prisma = new PrismaService(new ConfigService({ DATABASE_URL: dummyUrl, DATABASE_POOL_MAX: '4' }))
    expect(prisma.poolMax).toBe(4)
    await prisma.onModuleDestroy()
  })
})

const databaseUrl = localDatabaseUrl()
const live = databaseUrl ? it : it.skip

live('cancels a slow statement and keeps the connection in the pool', async () => {
  const prisma = new PrismaService(new ConfigService({
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: '2',
    DATABASE_STATEMENT_TIMEOUT_MS: '300',
    DATABASE_LONG_STATEMENT_TIMEOUT_MS: '5000'
  }))
  const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  try {
    await prisma.onModuleInit()
    expect(log).toHaveBeenCalledWith('Database pool maximum is 2')
    try {
      await prisma.$queryRaw`SELECT 1`
    } catch (error) {
      throw new Error(
        `PostgreSQL is not reachable. Start it with docker compose -f docker-compose.dev.yml up -d postgres. ${(error as Error).message}`
      )
    }
    await expect(prisma.$queryRaw`SELECT pg_sleep(1)`).rejects.toThrow(/statement timeout|cancel/i)
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`
    expect(Number(rows[0].ok)).toBe(1)
  } finally {
    log.mockRestore()
    await prisma.onModuleDestroy()
  }
}, 15_000)
