type ConfigReader = { get(key: string): unknown }

export const DATABASE_POOL_DEFAULTS = {
  max: 10,
  idleTimeoutMs: 10_000,
  connectionTimeoutMs: 5_000,
  statementTimeoutMs: 10_000,
  longStatementTimeoutMs: 120_000
} as const

function positiveInt(raw: unknown, fallback: number, key: string): number {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${key} must be a positive integer`)
  }
  return value
}

/** Pool size and statement limits for the 2-vCPU API process. */
export function readDatabasePoolConfig(config: ConfigReader) {
  const max = positiveInt(config.get('DATABASE_POOL_MAX'), DATABASE_POOL_DEFAULTS.max, 'DATABASE_POOL_MAX')
  const idleTimeoutMs = positiveInt(
    config.get('DATABASE_POOL_IDLE_MS'),
    DATABASE_POOL_DEFAULTS.idleTimeoutMs,
    'DATABASE_POOL_IDLE_MS'
  )
  const connectionTimeoutMs = positiveInt(
    config.get('DATABASE_POOL_CONNECT_MS'),
    DATABASE_POOL_DEFAULTS.connectionTimeoutMs,
    'DATABASE_POOL_CONNECT_MS'
  )
  const statementTimeoutMs = positiveInt(
    config.get('DATABASE_STATEMENT_TIMEOUT_MS'),
    DATABASE_POOL_DEFAULTS.statementTimeoutMs,
    'DATABASE_STATEMENT_TIMEOUT_MS'
  )
  const longStatementTimeoutMs = positiveInt(
    config.get('DATABASE_LONG_STATEMENT_TIMEOUT_MS'),
    DATABASE_POOL_DEFAULTS.longStatementTimeoutMs,
    'DATABASE_LONG_STATEMENT_TIMEOUT_MS'
  )
  if (longStatementTimeoutMs < statementTimeoutMs) {
    throw new Error('DATABASE_LONG_STATEMENT_TIMEOUT_MS must be at least DATABASE_STATEMENT_TIMEOUT_MS')
  }
  return { max, idleTimeoutMs, connectionTimeoutMs, statementTimeoutMs, longStatementTimeoutMs }
}
