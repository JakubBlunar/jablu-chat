import { easterSunday, seasonalDay } from './calendar'

it.each([
  [2026, 4, 5],
  [2027, 3, 28],
  [2028, 4, 16],
  [2029, 4, 1],
  [2038, 4, 25],
  [1954, 4, 18],
  [1981, 4, 19],
  [1818, 3, 22]
])('resolves Western Easter and its inclusive window in %i', (year, month, day) => {
  const relative = (days: number) => new Date(year, month - 1, day + days)
  expect(easterSunday(year)).toEqual(relative(0))
  expect(seasonalDay(relative(-8))).toBeNull()
  expect(seasonalDay(relative(-7))).toEqual({ season: 'easter', stage: 0 })
  expect(seasonalDay(relative(-4))?.stage).toBe(1)
  expect(seasonalDay(relative(-1))?.stage).toBe(2)
  expect(seasonalDay(relative(1))?.season).toBe('easter')
  expect(seasonalDay(relative(2))).toBeNull()
})

it.each([
  ['christmas', 12, 1, 12, 26],
  ['new-year', 12, 27, 1, 6],
  ['valentine', 2, 12, 2, 15],
  ['summer', 7, 1, 7, 14],
  ['halloween', 10, 20, 11, 2]
] as const)('uses inclusive local dates for %s', (season, m, d, endMonth, endDay) => {
  const year = endMonth < m ? 2027 : 2026
  expect(seasonalDay(new Date(2026, m - 1, d - 1, 23, 59))?.season).not.toBe(season)
  expect(seasonalDay(new Date(2026, m - 1, d))?.season).toBe(season)
  expect(seasonalDay(new Date(year, endMonth - 1, endDay, 23, 59))?.season).toBe(season)
  expect(seasonalDay(new Date(year, endMonth - 1, endDay + 1))?.season).not.toBe(season)
})
