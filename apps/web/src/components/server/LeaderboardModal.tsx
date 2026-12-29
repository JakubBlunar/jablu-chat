import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { UserAvatar } from '@/components/UserAvatar'
import { Spinner } from '@/components/ui'
import { api } from '@/lib/api'
import { withLocalErrors } from '@/lib/api/localErrors'
import { userFacingErrorMessage } from '@/lib/apiErrorMessages'
import { serverDisplayName } from '@/lib/serverProfile'
import { useMemberStore } from '@/stores/member.store'
import { getAppIntlLocale } from '@/lib/format-time'

type LeaderboardRow = Awaited<ReturnType<typeof api.getXpLeaderboard>>[number]
type Progress = Awaited<ReturnType<typeof api.getMyXpProgress>>

export function LeaderboardModal({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { t } = useTranslation('nav')
  const { t: tServer } = useTranslation('server')
  const { t: tCommon } = useTranslation('common')
  const members = useMemberStore((s) => s.members)
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null)
  const [me, setMe] = useState<Progress | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setError(null)
    withLocalErrors(() => Promise.all([
      api.getXpLeaderboard(serverId),
      api.getMyXpProgress(serverId).catch(() => null)
    ]))
      .then(([list, progress]) => {
        if (cancelled) return
        setRows(list)
        setMe(progress)
      })
      .catch((e) => {
        if (cancelled) return
        setError(userFacingErrorMessage(e, tServer('leaderboard.loadFailed')))
        setRows([])
      })
    return () => {
      cancelled = true
    }
  }, [serverId, tServer])

  return createPortal(
    <ModalOverlay onClose={onClose} maxWidth="max-w-[520px]" zIndex="z-[120]">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">{t('leaderboard')}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-gray-400 transition hover:text-white"
          aria-label={tCommon('close')}
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <p className="mt-2 text-sm text-gray-400">{tServer('leaderboard.description')}</p>
      <details className="mt-3 rounded-md border border-white/10 bg-surface-darkest p-3 text-sm">
        <summary className="cursor-pointer font-medium text-gray-200">{tServer('leaderboard.howItWorks')}</summary>
        <dl className="mt-3 space-y-3 text-xs text-gray-400">
          {['earning', 'levels', 'ranking', 'scope'].map((topic) => (
            <div key={topic}>
              <dt className="font-medium text-gray-200">{tServer(`leaderboard.faq.${topic}Question`)}</dt>
              <dd className="mt-1">{tServer(`leaderboard.faq.${topic}Answer`)}</dd>
            </div>
          ))}
        </dl>
      </details>

      {me && <MyProgressCard progress={me} />}

      {error && (
        <div className="mt-4 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</div>
      )}

      <div className="mt-4 max-h-[50vh] space-y-1 overflow-y-auto pr-1">
        {rows === null ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-400">
            {tServer('leaderboard.empty')}
          </p>
        ) : (
          rows.map((r) => (
            <div
              key={r.userId}
              className="flex items-center gap-3 rounded-md px-2 py-2 transition hover:bg-white/[0.04]"
            >
              <span className={`w-6 shrink-0 text-sm font-semibold ${rankColor(r.rank)}`}>
                #{r.rank}
              </span>
              <UserAvatar
                username={r.user.username}
                avatarUrl={r.user.avatarUrl}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-white">
                  {serverDisplayName(r.user, serverId, members)}
                </div>
                <div className="text-xs text-gray-400">{tServer('leaderboard.level', { level: r.level })}</div>
              </div>
              <div className="shrink-0 text-xs text-gray-400 tabular-nums">
                {r.xp.toLocaleString(getAppIntlLocale())} XP
              </div>
            </div>
          ))
        )}
      </div>
    </ModalOverlay>,
    document.body
  )
}

function rankColor(rank: number): string {
  if (rank === 1) return 'text-yellow-400'
  if (rank === 2) return 'text-gray-300'
  if (rank === 3) return 'text-amber-600'
  return 'text-gray-500'
}

function MyProgressCard({ progress }: { progress: Progress }) {
  const { t } = useTranslation('server')
  const locale = getAppIntlLocale()
  const pct =
    progress.xpNeededForLevel > 0
      ? Math.min(100, Math.round((progress.xpIntoLevel / progress.xpNeededForLevel) * 100))
      : 0
  return (
    <div className="mt-4 rounded-md border border-white/10 bg-surface-darkest p-3">
      <div className="flex items-baseline justify-between">
        <div>
          <span className="text-xs uppercase tracking-wide text-gray-400">{t('leaderboard.yourLevel')}</span>
          <div className="text-2xl font-semibold text-white">{t('leaderboard.level', { level: progress.level })}</div>
        </div>
        <div className="text-right text-xs text-gray-400 tabular-nums">
          <div>{progress.xpIntoLevel.toLocaleString(locale)} / {progress.xpNeededForLevel.toLocaleString(locale)} XP</div>
          <div className="mt-0.5">{t('leaderboard.totalXp', { xp: progress.xp.toLocaleString(locale) })}</div>
        </div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/5">
        <div
          className="h-full bg-primary transition-all"
          style={{ width: `${pct}%` }}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          role="progressbar"
        />
      </div>
    </div>
  )
}
