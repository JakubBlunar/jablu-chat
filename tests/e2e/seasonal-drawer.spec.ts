import { expect, test } from '@playwright/test'
import { loginAs } from './helpers'

test('seasonal artwork scrolls after the last row on desktop and mobile', async ({ page }) => {
  await loginAs(page, 'user')
  await page.goto('/?season=christmas')
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) {
      await page.evaluate(async () => {
        const path = '/src/stores/layout.store.ts'
        const { useLayoutStore } = await import(path)
        useLayoutStore.getState().openNavDrawer()
      })
    }

    const hat = page.locator('aside [data-accent-season="christmas"]')
    await expect(hat).toBeVisible()
    expect(await hat.evaluate((svg) => {
      const bounds = svg.getBoundingClientRect()
      const rail = svg.closest('aside')!.getBoundingClientRect()
      return bounds.left >= rail.left && bounds.top >= rail.top && bounds.right <= rail.right &&
        getComputedStyle(svg).pointerEvents === 'none'
    })).toBe(true)

    const space = page.locator('.village-space')
    const scene = space.locator('svg')
    await expect(scene).toBeVisible()
    expect(await space.evaluate((el) => {
      const art = el.querySelector('svg')!.getBoundingClientRect()
      const viewport = el.closest('.simplebar-content-wrapper')!
      return art.top >= el.getBoundingClientRect().top &&
        Math.abs(art.bottom - viewport.getBoundingClientRect().bottom) < 1 &&
        viewport.scrollHeight === viewport.clientHeight
    })).toBe(true)

    // Simulate more rows without creating or changing any server data.
    await space.evaluate((el) => {
      const rows = document.createElement('div')
      rows.style.height = '1000px'
      rows.dataset.testid = 'extra-rows'
      el.before(rows)
    })
    await expect(scene).not.toBeInViewport()
    await space.evaluate((el) => {
      const viewport = el.closest('.simplebar-content-wrapper')!
      viewport.scrollTop = viewport.scrollHeight
    })
    await expect(scene).toBeInViewport({ ratio: 0.99 })
    expect(await space.evaluate((el) => {
      const art = el.querySelector('svg')!.getBoundingClientRect()
      const lastRow = el.previousElementSibling!.getBoundingClientRect()
      const viewport = el.closest('.simplebar-content-wrapper')!.getBoundingClientRect()
      return art.top >= lastRow.bottom && Math.abs(art.bottom - viewport.bottom) < 1
    })).toBe(true)
    await expect(hat).toBeVisible()
    await page.getByTestId('extra-rows').evaluate((el) => el.remove())
    await expect(scene).toBeInViewport({ ratio: 0.99 })
  }
})

test('decorations default to automatic and the opt-out survives a reload', async ({ page }) => {
  await loginAs(page, 'user')
  await page.goto('/?season=christmas')
  await expect(page.locator('.village-space')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/stores/settings.store.ts'
    const { useSettingsStore } = await import(path)
    useSettingsStore.getState().setDecorations('off')
  })
  await page.reload()
  await expect(page.locator('aside').first()).toBeVisible()
  await expect(page.locator('.village-space, [data-accent-season]')).toHaveCount(0)
  expect(await page.evaluate(async () => {
    const path = '/src/stores/settings.store.ts'
    return (await import(path)).useSettingsStore.getState().decorations
  })).toBe('off')
})
