import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalFooter } from '@/components/ui/ModalFooter'
import { ModalHeader } from '@/components/ui/ModalHeader'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { Toggle } from '@/components/ui/Toggle'
import { supportsBackgroundBlur } from '@/lib/backgroundBlur'
import {
  type CameraQuality,
  CAMERA_PRESETS,
  getSavedCameraQuality,
  setSavedCameraQuality,
  getSavedBlurEnabled,
  setSavedBlurEnabled
} from '@/lib/deviceSettings'

type Props = {
  mode: 'start' | 'edit'
  onConfirm: (quality: CameraQuality, blur: boolean) => void
  onClose: () => void
}

const QUALITY_OPTIONS = Object.keys(CAMERA_PRESETS) as CameraQuality[]
const canBlur = supportsBackgroundBlur()

export function CameraSettingsModal({ mode, onConfirm, onClose }: Props) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useTranslation('voice')
  const [quality, setQuality] = useState<CameraQuality>(getSavedCameraQuality)
  const [blur, setBlur] = useState(canBlur ? getSavedBlurEnabled() : false)

  function handleConfirm() {
    setSavedCameraQuality(quality)
    setSavedBlurEnabled(canBlur ? blur : false)
    onConfirm(quality, canBlur ? blur : false)
  }

  return (
    <ModalOverlay onClose={onClose} zIndex="z-[200]" noPadding>
      <ModalHeader
        title={mode === 'start' ? t('cameraSetup.startTitle') : t('cameraSetup.editTitle')}
        onClose={onClose}
        closeLabel={tCommon('close')}
      />

        <div className="space-y-5 px-6 py-5">
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">{t('cameraSetup.resolution')}</h3>
            <div className="flex gap-2">
              {QUALITY_OPTIONS.map((q) => {
                const preset = CAMERA_PRESETS[q]
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuality(q)}
                    className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition ${
                      quality === q ? 'bg-primary text-primary-text' : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
                    }`}
                  >
                    <span className="block">{q}</span>
                    <span className="block text-[10px] opacity-60">
                      {preset.width}x{preset.height}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">{t('cameraSetup.backgroundBlur')}</h3>
            {canBlur ? (
              <div
                onClick={() => setBlur(!blur)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-md bg-surface-darkest px-4 py-3 transition hover:bg-white/5"
              >
                <Toggle checked={blur} onChange={setBlur} />
                <div className="text-left">
                  <span className="block text-sm text-gray-200">{t('cameraSetup.blurBackground')}</span>
                  <span className="block text-[11px] text-gray-500">
                    {t('cameraSetup.blurBackgroundHint')}
                  </span>
                </div>
              </div>
            ) : (
              <p className="rounded-md bg-surface-darkest px-4 py-3 text-[11px] text-gray-500">
                {t('cameraSetup.blurUnsupported')}
              </p>
            )}
          </div>
        </div>

        <ModalFooter
          divided
          onCancel={onClose}
          onConfirm={handleConfirm}
          cancelLabel={tCommon('cancel')}
          confirmLabel={mode === 'start' ? t('cameraSetup.startCamera') : t('cameraSetup.applyChanges')}
        />
    </ModalOverlay>
  )
}
