// Loaded only by the isolated benchmark container.
const { monitorEventLoopDelay, performance } = require('node:perf_hooks')
const { generateVAPIDKeys } = require('/app/node_modules/web-push')
const { InAppNotificationsService } = require('/app/dist/in-app-notifications/in-app-notifications.service')
if (process.env.BENCH_WEB_PUSH === 'on') {
  const { publicKey, privateKey } = generateVAPIDKeys()
  process.env.VAPID_PUBLIC_KEY = publicKey
  process.env.VAPID_PRIVATE_KEY = privateKey
}

function report(sample) {
  console.log('FANOUT_BENCH ' + JSON.stringify({ at: Date.now(), ...sample }))
}

for (const method of ['recordMentions', 'recordChannelMessage']) {
  const original = InAppNotificationsService.prototype[method]
  InAppNotificationsService.prototype[method] = async function (users, input) {
    const start = performance.now()
    const result = await original.call(this, users, input)
    if (users.length > 100) report({ method, id: input.messageId, ms: performance.now() - start })
    return result
  }
}

const delay = monitorEventLoopDelay({ resolution: 10 })
delay.enable()
let previous = performance.eventLoopUtilization()
setInterval(() => {
  const now = performance.eventLoopUtilization()
  report({ loopMaxMs: delay.max / 1e6, utilization: performance.eventLoopUtilization(now, previous).utilization })
  previous = now
  delay.reset()
}, 500).unref()
