import { fallbackApiErrorMessage, looksLikeMarkup, readApiError } from '@/lib/api/errors'

const ADMIN_TOKEN_KEY = 'chat-admin-token'

export function getStoredToken(): string {
  return sessionStorage.getItem(ADMIN_TOKEN_KEY) ?? ''
}

export function setStoredToken(token: string) {
  sessionStorage.setItem(ADMIN_TOKEN_KEY, token)
}

export function clearStoredToken() {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY)
}

export async function adminFetch<T>(path: string, opts?: { method?: string; body?: unknown }): Promise<T> {
  const token = getStoredToken()
  const res = await fetch(path, {
    method: opts?.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': token
    },
    body: opts?.body ? JSON.stringify(opts.body) : undefined
  })
  if (!res.ok) {
    const err = await readApiError(res)
    throw new Error(looksLikeMarkup(err.message) ? fallbackApiErrorMessage(res.status, res.statusText) : err.message)
  }
  if (res.status === 204) return undefined as T
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error(fallbackApiErrorMessage(res.status >= 400 ? res.status : 503, res.statusText))
  }
  return res.json() as Promise<T>
}
