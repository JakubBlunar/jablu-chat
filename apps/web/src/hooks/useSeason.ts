import { useSyncExternalStore } from 'react'
import { seasonalDay, seasons, type Season } from '@/lib/seasonal/calendar'
import { useSettingsStore } from '@/stores/settings.store'

declare const __JABLU_DEV__: boolean
// Vite development only. Open ?season=christmas (or none) to preview the full scene.
const preview =
  typeof __JABLU_DEV__ !== 'undefined' && __JABLU_DEV__ ? new URLSearchParams(location.search).get('season') : null

function today() {
  if (preview === 'none') return null
  if (seasons.includes(preview as Season)) return { season: preview as Season, stage: 2 }
  return seasonalDay(new Date())
}

let current = today()
const subscribers = new Set<() => void>()
let timer: number
function refresh() {
  window.clearTimeout(timer)
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  timer = window.setTimeout(refresh, midnight.getTime() - now.getTime())
  const next = today()
  if (next?.season === current?.season && next?.stage === current?.stage) return
  current = next
  subscribers.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  subscribers.add(fn)
  if (subscribers.size === 1) {
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
  }
  return () => {
    subscribers.delete(fn)
    if (!subscribers.size) {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }
}

const snapshot = () => current
export function useSeason(icon = false) {
  const mode = useSettingsStore((s) => s.decorations)
  const day = useSyncExternalStore(subscribe, snapshot, snapshot)
  return mode === 'off' || (!icon && mode === 'subtle') ? null : day
}
