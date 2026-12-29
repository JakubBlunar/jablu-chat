import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { api } from '@/lib/api'
import { withLocalErrors } from '@/lib/api/localErrors'
import { beforeEvent, inOneHour, tomorrowMorning } from '@/lib/reminderTimes'
import { showToast } from '@/stores/toast.store'

export function RemindDialog({
  messageId,
  eventId,
  eventStartAt,
  onClose
}: {
  messageId?: string
  eventId?: string
  eventStartAt?: string | null
  onClose: () => void
}) {
  const { t } = useTranslation('chat')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const early = eventStartAt ? beforeEvent(eventStartAt) : null

  const choose = async (fireAt: string) => {
    setBusy(true)
    setError(false)
    try {
      await withLocalErrors(() => api.createReminder({ messageId, eventId, fireAt }))
      showToast(t('remindSet'), '')
      onClose()
    } catch {
      setError(true)
      setBusy(false)
    }
  }

  return createPortal(
    <ModalOverlay onClose={onClose} zIndex="z-[130]" aria-label={t('actionRemindMe')}>
      <h2 className="mb-3 text-lg font-semibold text-white">{t('actionRemindMe')}</h2>
      <div className="flex flex-col gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void choose(inOneHour())}>
          {t('remindInOneHour')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void choose(tomorrowMorning())}>
          {t('remindTomorrowMorning')}
        </Button>
        {early && (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void choose(early)}>
            {t('remindBeforeEvent')}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void api
              .cancelReminder({ messageId, eventId })
              .then(() => {
                showToast(t('remindCleared'), '')
                onClose()
              })
              .catch(() => {
                setError(true)
                setBusy(false)
              })
          }}
        >
          {t('remindCancel')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {t('remindError')}
        </p>
      )}
    </ModalOverlay>,
    document.body
  )
}
