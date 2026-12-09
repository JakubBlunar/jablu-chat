import { act, render } from '@testing-library/react'
import { useSettingsStore } from '@/stores/settings.store'
import { SeasonalAccent, VillageSpace } from './Decorations'

afterEach(() => {
  jest.useRealTimers()
  useSettingsStore.getState().setDecorations('auto')
})

it('switches at midnight, catches up after sleep and respects the appearance setting', () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 26, 23, 59, 59))
  const { container, unmount } = render(
    <>
      <SeasonalAccent />
      <VillageSpace />
    </>
  )
  const village = () => container.querySelector('[data-season]')?.getAttribute('data-season')
  expect(village()).toBe('christmas')
  act(() => jest.advanceTimersByTime(1000))
  expect(village()).toBe('new-year')
  jest.setSystemTime(new Date(2027, 0, 7))
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(container.childElementCount).toBe(0)
  jest.setSystemTime(new Date(2027, 2, 28))
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(village()).toBe('easter')
  act(() => useSettingsStore.getState().setDecorations('subtle'))
  expect(village()).toBeUndefined()
  expect(container.querySelector('[data-accent-season]')).toBeTruthy()
  act(() => useSettingsStore.getState().setDecorations('off'))
  expect(container.childElementCount).toBe(0)
  unmount()
})
