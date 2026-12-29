import { Button, Input } from '@/components/ui'
import { useEffect, useState } from 'react'
import { setStoredToken } from './adminApi'
import { formatRetryTime } from './adminFormatters'

export function AdminLogin({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [lockoutSeconds, setLockoutSeconds] = useState(0)

  const isLocked = lockoutSeconds > 0

  useEffect(() => {
    if (!isLocked) return
    const id = setInterval(() => {
      setLockoutSeconds((s) => {
        if (s <= 1) return 0
        return s - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [isLocked])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (lockoutSeconds > 0) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      })
      const contentType = res.headers.get('content-type') ?? ''
      if (!contentType.includes('application/json')) {
        setError(res.status === 502 || res.status === 503 || res.status === 504
          ? 'The server is updating or temporarily unreachable. Please wait a moment and try again.'
          : 'Connection failed')
        return
      }
      const data = (await res.json()) as {
        ok: boolean
        token?: string
        retryAfter?: number
        message?: string
      }
      if (data.ok && data.token) {
        setStoredToken(data.token)
        onLogin()
      } else if (!res.ok && (res.status === 502 || res.status === 503 || res.status === 504)) {
        setError('The server is updating or temporarily unreachable. Please wait a moment and try again.')
      } else {
        if (data.retryAfter) {
          setLockoutSeconds(data.retryAfter)
          setError(`Too many failed attempts. Try again in ${formatRetryTime(data.retryAfter)}.`)
        } else {
          setError('Invalid credentials')
        }
      }
    } catch {
      setError('Connection failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-surface-darkest">
      <div className="flex min-h-full items-center justify-center p-4">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="w-full max-w-sm rounded-lg bg-surface-dark p-8 shadow-2xl ring-1 ring-white/10"
        >
        <h1 className="text-2xl font-bold text-white">Admin Panel</h1>
        <p className="mt-2 text-sm text-gray-400">Enter your superadmin credentials to continue.</p>
        <div className="mt-5">
          <Input
            id="admin-username"
            name="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username"
            autoComplete="username"
            autoFocus
            disabled={isLocked}
          />
        </div>
        <div className="mt-3">
          <Input
            id="admin-password"
            name="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoComplete="current-password"
            disabled={isLocked}
          />
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        {isLocked && <p className="mt-1 text-xs text-gray-500">Locked for {formatRetryTime(lockoutSeconds)}</p>}
        <Button
          variant="primary"
          size="lg"
          type="submit"
          fullWidth
          className="mt-4 font-medium"
          disabled={busy || !username || !password || isLocked}
          loading={busy}
        >
          {busy ? 'Checking…' : isLocked ? 'Locked' : 'Login'}
        </Button>
        </form>
      </div>
    </div>
  )
}
