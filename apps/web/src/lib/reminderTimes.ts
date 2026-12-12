const HOUR = 60 * 60 * 1000
const FIFTEEN_MINUTES = 15 * 60 * 1000
const MIN_LEAD = 30_000

export function inOneHour(now = Date.now()) {
  return new Date(now + HOUR).toISOString()
}

/** 09:00 on the next local day. */
export function tomorrowMorning(now = new Date()) {
  const next = new Date(now)
  next.setDate(next.getDate() + 1)
  next.setHours(9, 0, 0, 0)
  return next.toISOString()
}

/** Fifteen minutes before the event, when that moment is still ahead. */
export function beforeEvent(startAt: string, now = Date.now()) {
  const at = new Date(startAt).getTime() - FIFTEEN_MINUTES
  if (!Number.isFinite(at) || at < now + MIN_LEAD) return null
  return new Date(at).toISOString()
}
