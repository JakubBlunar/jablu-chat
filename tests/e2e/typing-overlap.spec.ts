import { expect, test, type Page } from '@playwright/test'
import { apiCall, createTestServer, loginAs } from './helpers'

const composer = (page: Page) => page.locator('.chat-composer textarea')
const typing = (page: Page) =>
  page.locator('[aria-live="polite"][aria-atomic="true"]').filter({ hasText: /is typing…/ })

async function sendWhileBothTyping(sender: Page, writer: Page, pause = false) {
  const message = 'Sending while you are typing ' + Date.now()
  await Promise.all([composer(sender).fill(message), composer(writer).fill('My reply ' + Date.now())])
  await Promise.all([expect(typing(sender)).toBeVisible(), expect(typing(writer)).toBeVisible()])
  if (pause) {
    // Type inside the 2s throttle window, then pause across the 3s expiry.
    await composer(writer).pressSequentially(' almost done', { delay: 120 })
    await sender.waitForTimeout(1000)
  }
  // Sample every rendered frame so an eventual reappearance cannot hide a gap.
  await typing(sender).evaluate((indicator) => {
    const text = indicator.textContent
    const start = performance.now()
    const samples = { frames: 0, gaps: [] as number[], running: true }
    Object.assign(window, { typingSamples: samples })
    function sample() {
      if (!samples.running) return
      samples.frames++
      const rect = indicator.getBoundingClientRect()
      const top = document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2)
      if (
        indicator.textContent !== text ||
        !indicator.contains(top) ||
        !indicator.checkVisibility({ opacityProperty: true })
      ) {
        samples.gaps.push(Math.round(performance.now() - start))
      }
      requestAnimationFrame(sample)
    }
    sample()
  })
  await Promise.all([
    (async () => {
      if (pause) await writer.waitForTimeout(1000)
      await composer(writer).pressSequentially(' is still being written here', { delay: 145 })
    })(),
    (async () => {
      await composer(sender).press('Enter')
      await expect(composer(sender)).toHaveValue('')
      await expect(writer.getByRole('log').getByText(message, { exact: true })).toBeVisible()
      await expect(typing(writer)).toHaveCount(0, { timeout: 2000 })
    })()
  ])
  const samples = await sender.evaluate(() => {
    const state = (window as Window & { typingSamples?: { frames: number; gaps: number[]; running: boolean } })
      .typingSamples!
    state.running = false
    return state
  })
  console.log(
    sender.url().includes('@me') ? 'DM' : 'Channel',
    pause ? 'pause' : 'continuous',
    samples.frames,
    'frames, gap frames',
    samples.gaps.length,
    'first/last ms',
    samples.gaps[0],
    samples.gaps.at(-1)
  )
  expect(samples.frames).toBeGreaterThan(10)
  expect.soft(samples.gaps).toEqual([])
  await expect(typing(sender)).toBeVisible()
  await composer(writer).press('Enter')
  await expect(typing(sender)).toHaveCount(0, { timeout: 2000 })
}

test('sending at the latest message keeps the other writer visible', async ({ page, browser, request }) => {
  const other = await browser.newPage()
  let serverId: string | undefined
  try {
    await Promise.all([loginAs(page, 'user'), loginAs(other, 'admin')])
    const server = await createTestServer(page, request)
    serverId = server.id
    const invite = await apiCall(page, 'post', `/api/servers/${serverId}/invites`, {})
    await apiCall(other, 'post', `/api/invites/${invite.code}/join`)
    const channels = await apiCall(page, 'get', `/api/servers/${serverId}/channels`)
    const channel = channels.find((c: { type: string }) => c.type === 'text')
    const open = async (path: string) => {
      await Promise.all(
        [page, other].map(async (client) => {
          await client.goto(path)
          await expect(composer(client)).toBeEnabled()
          await expect(client.getByRole('log')).toBeVisible()
        })
      )
    }
    await open(`/channels/${serverId}/${channel.id}`)
    await sendWhileBothTyping(page, other)
    await sendWhileBothTyping(other, page)
    await sendWhileBothTyping(page, other, true)

    // DMs persist outside the temporary server. Only run this part on disposable accounts.
    if (process.env.TYPING_TEST_DISPOSABLE_USERS === '1') {
      const recipientId = await other.evaluate(async () => {
        const path = '/src/stores/auth.store.ts'
        return (await import(path)).useAuthStore.getState().user.id
      })
      const dm = await apiCall(page, 'post', '/api/dm', { recipientId })
      await open(`/channels/@me/${dm.id}`)
      await sendWhileBothTyping(page, other)
      await sendWhileBothTyping(other, page)
      await sendWhileBothTyping(page, other, true)
    }
  } finally {
    if (serverId) await apiCall(page, 'delete', `/api/servers/${serverId}`)
    await other.close()
  }
})
