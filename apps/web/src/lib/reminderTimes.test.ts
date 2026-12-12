import { beforeEvent, inOneHour, tomorrowMorning } from './reminderTimes'

it('places one hour ahead and tomorrow morning at 09:00 local', () => {
  const now = new Date(2026, 5, 2, 22, 15, 0)
  expect(inOneHour(now.getTime())).toBe(new Date(now.getTime() + 60 * 60 * 1000).toISOString())
  const morning = new Date(tomorrowMorning(now))
  expect(morning.getDate()).toBe(3)
  expect(morning.getHours()).toBe(9)
  expect(morning.getMinutes()).toBe(0)
})

it('offers 15 minutes before an event only when that moment is still ahead', () => {
  const now = new Date(2026, 5, 2, 12, 0, 0).getTime()
  const later = new Date(now + 2 * 60 * 60 * 1000).toISOString()
  expect(beforeEvent(later, now)).toBe(new Date(now + 2 * 60 * 60 * 1000 - 15 * 60 * 1000).toISOString())
  const soon = new Date(now + 10 * 60 * 1000).toISOString()
  expect(beforeEvent(soon, now)).toBeNull()
})
