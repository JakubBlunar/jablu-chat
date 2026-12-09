const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { mkdirSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { setTimeout: sleep } = require('node:timers/promises')
const { Client } = require('../../../apps/server/node_modules/pg')
const Redis = require('../../../apps/server/node_modules/ioredis')
const { io } = require('../../../apps/web/node_modules/socket.io-client')
const { seed } = require('./fixture.cjs')

const origin = 'http://127.0.0.1:33015'
const db = new Client({ connectionString: 'postgresql://bench:bench@127.0.0.1:55435/fanout_bench' })
const redis = new Redis('redis://127.0.0.1:56385', { lazyConnect: true, retryStrategy: () => null })
const sessions = []
const duration = 5000
const blocks = Number(process.env.FANOUT_BLOCKS ?? 8)
assert(Number.isSafeInteger(blocks) && blocks >= 1 && blocks <= 32)
const compose = ['compose', '-f', path.join(__dirname, 'compose.yml')]
const rows = []
let sequence = 0
let sequenceWriter = 0

async function json(url, options = {}) {
  const response = await fetch(origin + url, { signal: AbortSignal.timeout(15000), ...options })
  if (!response.ok) throw new Error(`${url} returned ${response.status}: ${await response.text()}`)
  return response.json()
}

async function session(user, password, channel) {
  const { accessToken } = await json('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: user.email, password })
  })
  const socket = io(origin, { transports: ['websocket'], auth: { token: accessToken, messageActivityVersion: 1 },
    autoConnect: false, reconnection: false })
  sessions.push(socket)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket initialization timed out')), 15000)
    socket.once('connect_error', error => { clearTimeout(timer); reject(error) })
    socket.once('voice:participants', () => { clearTimeout(timer); resolve() })
    socket.connect()
  })
  const watch = await socket.timeout(10000).emitWithAck('channel:watch', { channelId: channel })
  assert(watch.ok)
  return { socket, accessToken }
}

async function send(socket, channelId, content) {
  const ack = await socket.timeout(15000).emitWithAck('message:send', { channelId, content, clientMessageId: randomUUID() })
  assert.equal(ack.ok, true, JSON.stringify(ack.error))
  return ack.message.id
}

// The clock starts before issuing the send. Match the actual wire message on a separate client.
async function ordinarySend(writer, reader, channelId) {
  const content = 'ordinary-' + (++sequence)
  const start = performance.now()
  let handler, timer
  const delivered = new Promise((resolve, reject) => {
    handler = m => { if (m.content === content && m.channelId === channelId) resolve({ id: m.id, ms: performance.now() - start }) }
    reader.on('message:new', handler)
    timer = setTimeout(() => reject(new Error('Live delivery timed out')), 15000)
  })
  try {
    const [receipt, live] = await Promise.all([
      send(writer, channelId, content).then(id => ({ id, ms: performance.now() - start })), delivered
    ])
    assert.equal(receipt.id, live.id)
    return { ack: receipt.ms, live: live.ms }
  } finally {
    clearTimeout(timer)
    reader.off('message:new', handler)
  }
}

async function verifyFanout(events, channel) {
  const deadline = performance.now() + 30000
  for (const event of events) {
    const key = event.mention ? 'mention:' + event.id : 'channel:' + channel
    for (;;) {
      const result = await db.query(`SELECT count(*)::int AS count FROM in_app_notifications
        WHERE dedupe_key=$1 AND payload->>'messageId'=$2`, [key, event.id])
      if (result.rows[0].count === 4999) break
      if (performance.now() > deadline) throw new Error('Incomplete fan-out: ' + JSON.stringify(result.rows[0]))
      await sleep(200)
    }
  }
}

async function trial(scenario, fixture, clients) {
  const [announcer, reader, ...writers] = clients
  const samples = [], events = [], work = []
  const epoch = Date.now(), start = performance.now()
  function schedule(offset, operation) {
    work.push(sleep(Math.max(0, start + offset - performance.now())).then(async () => {
      const lag = performance.now() - start - offset
      const sample = await operation()
      if (sample) samples.push({ offset, lag, ...sample })
    }))
  }
  const bursts = { idle: 0, plain: 1, single: 1, triple: 3 }
  for (let i = 0; i < bursts[scenario]; i++) {
    const offset = i * 500
    schedule(offset, async () => {
      const at = performance.now()
      const mention = scenario !== 'plain'
      const id = await send(announcer.socket, fixture.big, (mention ? '@everyone ' : '') + 'announcement ' + (++sequence))
      events.push({ offset, id, mention, ack: performance.now() - at })
    })
  }
  for (let offset = 30; offset < duration; offset += 100) {
    schedule(offset, async () => {
      const at = performance.now()
      const page = await json('/api/channels/' + fixture.small + '/messages?limit=50', {
        headers: { authorization: 'Bearer ' + reader.accessToken }
      })
      assert.equal(page.messages.length, 50)
      return { history: performance.now() - at }
    })
  }
  for (let offset = 50; offset < duration; offset += 100) {
    schedule(offset, async () => ({ queued: await redis.llen('push:queue') }))
  }
  for (let i = 0; i < duration / 250; i++) {
    const writer = writers[sequenceWriter++ % writers.length]
    schedule(80 + i * 250, () => ordinarySend(writer.socket, reader.socket, fixture.small))
  }
  const completed = await Promise.allSettled(work)
  const errors = completed.filter(r => r.status === 'rejected')
  if (errors.length) throw new Error(`${scenario}: ${errors.length} operations failed: ${errors[0].reason}`)
  await sleep(Math.max(0, start + duration - performance.now()))
  await verifyFanout(events, fixture.big)
  return { scenario, epoch, samples, events }
}

function percentile(values, p) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return +sorted[Math.ceil(p * sorted.length) - 1].toFixed(1)
}

async function main() {
  await db.connect()
  await redis.connect()
  const fixture = await seed(db)
  const clients = []
  for (const [index, user] of fixture.actors.entries()) {
    clients.push(await session(user, fixture.password, index === 0 ? fixture.big : fixture.small))
  }
  // Exercise both notification write paths before collecting warm measurements.
  for (const scenario of ['plain', 'single']) await trial(scenario, fixture, clients)
  const scenarios = ['idle', 'single', 'plain', 'triple']
  for (let block = 0; block < blocks; block++) {
    for (let slot = 0; slot < scenarios.length; slot++) {
      const scenario = scenarios[(block + slot) % scenarios.length]
      rows.push(await trial(scenario, fixture, clients))
    }
    console.log('Completed matched block ' + (block + 1) + '/' + blocks)
  }
  const counts = await db.query(`SELECT count(*)::int AS users, min(mention_count) AS lo, max(mention_count) AS hi
    FROM channel_read_states WHERE channel_id=$1 AND mention_count>0`, [fixture.big])
  assert.deepEqual(counts.rows[0], { users: 4999, lo: blocks * 4 + 1, hi: blocks * 4 + 1 })
  const logs = execFileSync('docker', [...compose, 'logs', '--no-color', '--no-log-prefix', 'api'], { encoding: 'utf8', maxBuffer: 16e6 })
  const probes = logs.split(/\r?\n/).filter(line => line.startsWith('FANOUT_BENCH ')).map(line => JSON.parse(line.slice(13)))
  const spans = new Map(probes.filter(p => p.id).map(p => [p.id, p]))
  for (const row of rows) {
    for (const event of row.events) {
      const span = spans.get(event.id)
      assert(span, 'Missing notification completion timing')
      event.writeMs = span.ms
      event.committedAt = span.at
    }
    row.loop = probes.filter(p => p.loopMaxMs !== undefined && p.at >= row.epoch && p.at < row.epoch + duration)
    assert(row.loop.length > 0, 'Missing API event loop samples')
  }
  for (const scenario of scenarios) {
    const trials = rows.filter(r => r.scenario === scenario)
    for (const [window, from, to] of [['burst', 0, 2000], ['tail', 2000, duration], ['whole', 0, duration]]) {
      const summary = { scenario, window }
      for (const metric of ['history', 'ack', 'live']) {
        const values = trials.flatMap(r => r.samples.filter(s => s.offset >= from && s.offset < to && s[metric] !== undefined).map(s => s[metric]))
        summary[metric] = { n: values.length, p50: percentile(values, .5), p95: percentile(values, .95), p99: percentile(values, .99) }
      }
      console.log(JSON.stringify(summary))
    }
    const announcements = trials.flatMap(trial => trial.events)
    const snapshots = trials.flatMap(trial => trial.samples.filter(sample => sample.queued !== undefined))
    console.log(JSON.stringify({
      scenario,
      announcementAckP95Ms: percentile(announcements.map(event => event.ack), .95),
      notificationWriterP95Ms: percentile(announcements.map(event => event.writeMs), .95),
      peakQueuedJobs: Math.max(...snapshots.map(sample => sample.queued)),
      lastCommitFromTrialStartMs: announcements.length
        ? Math.max(...trials.flatMap(trial => trial.events.map(event => event.committedAt - trial.epoch)))
        : null
    }))
  }
  const output = path.resolve(__dirname, '../../../.tmp-tests', 'notification-fanout-' + Date.now() + '.json')
  mkdirSync(path.dirname(output), { recursive: true })
  const webPush = execFileSync('docker', [...compose, 'exec', '-T', 'api', 'printenv', 'BENCH_WEB_PUSH'], { encoding: 'utf8' }).trim()
  writeFileSync(output, JSON.stringify({ webPush, blocks, duration, counters: counts.rows[0], trials: rows }, null, 2))
  console.log('Saved measurements to ' + output)
}

main().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  sessions.forEach(socket => socket.close())
  redis.disconnect()
  await db.end()
})
