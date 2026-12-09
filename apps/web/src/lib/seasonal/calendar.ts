export const seasons = ['christmas', 'new-year', 'valentine', 'easter', 'summer', 'halloween'] as const
export type Season = (typeof seasons)[number]
export type DecorationMode = 'auto' | 'subtle' | 'off'

// Oudin's Gregorian computus, https://aa.usno.navy.mil/faq/easter
export function easterSunday(year: number) {
  const century = Math.floor(year / 100)
  const cycle = year % 19
  const correction = Math.floor((century - 17) / 25)
  let moon = (century - Math.floor(century / 4) - Math.floor((century - correction) / 3) + 19 * cycle + 15) % 30
  if (moon === 29 || (moon === 28 && cycle > 10)) moon--
  const weekday = (year + Math.floor(year / 4) + moon + 2 - century + Math.floor(century / 4)) % 7
  return new Date(year, 2, 28 + moon - weekday)
}

export function seasonalDay(date: Date): { season: Season; stage: number } | null {
  const day = date.getDate()
  const key = (date.getMonth() + 1) * 100 + day
  if (key >= 1201 && key <= 1226) return { season: 'christmas', stage: day >= 24 ? 2 : day >= 16 ? 1 : 0 }
  if (key >= 1227 || key <= 106) return { season: 'new-year', stage: 0 }
  if (key >= 212 && key <= 215) return { season: 'valentine', stage: 0 }
  if (key >= 701 && key <= 714) return { season: 'summer', stage: 0 }
  if (key >= 1020 && key <= 1102) return { season: 'halloween', stage: key === 1031 ? 1 : 0 }
  if (key >= 315 && key <= 426) {
    // Count calendar days across the March DST transition.
    const sunday = easterSunday(date.getFullYear())
    const ordinal = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
    const offset = (ordinal(date) - ordinal(sunday)) / 86400000
    if (offset >= -7 && offset <= 1) return { season: 'easter', stage: offset >= -1 ? 2 : offset >= -4 ? 1 : 0 }
  }
  return null
}
