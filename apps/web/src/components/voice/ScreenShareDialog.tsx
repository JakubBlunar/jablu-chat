import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalFooter } from '@/components/ui/ModalFooter'
import { ModalHeader } from '@/components/ui/ModalHeader'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { Toggle } from '@/components/ui/Toggle'
import { isElectron } from '@/lib/electron'
import { useSettingsStore } from '@/stores/settings.store'

export type ScreenShareSettings = {
  resolution: '720p' | '1080p' | 'native'
  fps: 5 | 15 | 20 | 30
  audio: boolean
  highQualityAudio: boolean
}

const RESOLUTION_OPTIONS = ['720p', '1080p', 'native'] as const
const FPS_OPTIONS = [5, 15, 20, 30] as const

export function ScreenShareDialog({
  onConfirm,
  onClose
}: {
  onConfirm: (settings: ScreenShareSettings) => void | Promise<void>
  onClose: () => void
}) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useTranslation('voice')
  const [resolution, setResolution] = useState<ScreenShareSettings['resolution']>('1080p')
  const [fps, setFps] = useState<ScreenShareSettings['fps']>(30)
  const [audio, setAudio] = useState(false)
  const [highQualityAudio, setHighQualityAudio] = useState(
    () => useSettingsStore.getState().screenShareHighQualityAudio
  )
  const setScreenShareHighQualityAudio = useSettingsStore((s) => s.setScreenShareHighQualityAudio)

  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  async function share() {
    setBusy(true)
    setFailure(null)
    try {
      await onConfirm({ resolution, fps, audio, highQualityAudio: audio && highQualityAudio })
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      setFailure(
        name === 'AbortError' || name === 'NotAllowedError' ? t('screenNotSelected') : t('screenShareStartFailed')
      )
    } finally {
      setBusy(false)
    }
  }

  const supportsAudio = !isElectron || /win|linux/i.test(navigator.userAgent)

  return (
    <ModalOverlay onClose={onClose} zIndex="z-[200]" noPadding>
      <ModalHeader title={t('screenShareSetup.title')} onClose={onClose} closeLabel={tCommon('close')} />

      <div className="space-y-5 px-6 py-5">
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">{t('screenShareSetup.resolution')}</h3>
          <div className="flex gap-2">
            {RESOLUTION_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setResolution(r)}
                className={`flex-1 rounded-md px-3 py-2 text-sm font-medium capitalize transition ${
                  resolution === r
                    ? 'bg-primary text-primary-text'
                    : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
                }`}
              >
                {r === 'native' ? t('screenSharePicker.native') : r}
              </button>
            ))}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">{t('screenShareSetup.frameRate')}</h3>
          <div className="flex gap-2">
            {FPS_OPTIONS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFps(f)}
                className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition ${
                  fps === f ? 'bg-primary text-primary-text' : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
                }`}
              >
                {f} {t('screenShareSetup.fpsUnit')}
              </button>
            ))}
          </div>
        </div>

        {supportsAudio && (
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">{t('screenShareSetup.audio')}</h3>
            <div
              onClick={() => setAudio(!audio)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-md bg-surface-darkest px-4 py-3 transition hover:bg-white/5"
            >
              <Toggle checked={audio} onChange={setAudio} />
              <div className="text-left">
                <span className="block text-sm text-gray-200">{t('screenShareSetup.includeAudio')}</span>
                <span className="block text-[11px] text-gray-500">{t('screenShareSetup.includeAudioHint')}</span>
              </div>
            </div>
            {audio && (
              <div
                onClick={() => {
                  const next = !highQualityAudio
                  setHighQualityAudio(next)
                  setScreenShareHighQualityAudio(next)
                }}
                className="mt-2 flex w-full cursor-pointer items-center gap-3 rounded-md bg-surface-darkest px-4 py-3 transition hover:bg-white/5"
              >
                <Toggle
                  checked={highQualityAudio}
                  onChange={(v) => {
                    setHighQualityAudio(v)
                    setScreenShareHighQualityAudio(v)
                  }}
                />
                <div className="text-left">
                  <span className="block text-sm text-gray-200">{t('screenShareSetup.betterAudio')}</span>
                  <span className="block text-[11px] text-gray-500">{t('screenShareSetup.betterAudioHint')}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {failure && (
        <p role="alert" className="px-6 text-sm text-gray-300">
          {failure}
        </p>
      )}
      <ModalFooter
        divided
        onCancel={onClose}
        onConfirm={() => void share()}
        cancelLabel={tCommon('cancel')}
        confirmLabel={t('screenShareSetup.shareScreen')}
        loading={busy}
      />
    </ModalOverlay>
  )
}
