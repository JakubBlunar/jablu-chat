import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import { PrismaClient } from '../prisma-client'
import { readDatabasePoolConfig } from './pool-config'

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name)
  private readonly pool: Pool
  readonly poolMax: number
  readonly longStatementTimeoutMs: number

  constructor(config: ConfigService) {
    const connectionString = config.getOrThrow<string>('DATABASE_URL')
    const settings = readDatabasePoolConfig(config)
    // `PrismaPg({ connectionString })` uses a single connection; concurrent queries (e.g. Promise.all)
    // can hit P1017 ConnectionClosed. A pg Pool multiplexes queries safely.
    const pool = new Pool({
      connectionString,
      max: settings.max,
      idleTimeoutMillis: settings.idleTimeoutMs,
      connectionTimeoutMillis: settings.connectionTimeoutMs,
      options: `-c statement_timeout=${settings.statementTimeoutMs}`
    })
    super({ adapter: new PrismaPg(pool) })
    this.pool = pool
    this.poolMax = settings.max
    this.longStatementTimeoutMs = settings.longStatementTimeoutMs
  }

  async onModuleInit() {
    await this.$connect()
    this.logger.log(`Database pool maximum is ${this.poolMax}`)
  }

  /** Raises the statement limit for the rest of the current transaction. */
  useLongStatementTimeout(db: { $executeRawUnsafe(query: string): Promise<number> }) {
    return db.$executeRawUnsafe(`SELECT set_config('statement_timeout', '${this.longStatementTimeoutMs}', true)`)
  }

  async onModuleDestroy() {
    await this.$disconnect()
    await this.pool.end()
  }
}
