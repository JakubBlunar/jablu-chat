import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import SimpleBar from 'simplebar-react'
import { Button } from '@/components/ui/Button'
import { ModalHeader } from '@/components/ui/ModalHeader'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { Toggle } from '@/components/ui/Toggle'
import { isElectron } from '@/lib/electron'
import { type ScreenShareOptions, publishScreenShare } from './screenShareUtils'
import { useSettingsStore } from '@/stores/settings.store'

type ScreenSource = {
  id: string
  name: string
  thumbnail: string
  appIcon: string | null
}

const RESOLUTION_OPTIONS = ['720p', '1080p', 'native'] as const
const FPS_OPTIONS = [5, 15, 20, 30] as const

export function ScreenSharePicker() {
  const { t } = useTranslation('voice')
  const { t: tCommon } = useTranslation('common')
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [open, setOpen] = useState(false)
  const [selectedSource, setSelectedSource] = useState<string | null>(null)
  const [resolution, setResolution] = useState<ScreenShareOptions['resolution']>(() =>
    useSettingsStore.getState().screenShareResolution
  )
  const [fps, setFps] = useState<ScreenShareOptions['fps']>(() => useSettingsStore.getState().screenShareFps)
  const [highQualityAudio, setHighQualityAudio] = useState(() => useSettingsStore.getState().screenShareHighQualityAudio)
  const [includeAudio, setIncludeAudio] = useState(false)

  useEffect(() => {
    function handleEvent(
      e: Event
    ) {
      const detail = (e as CustomEvent<{ sources: ScreenSource[]; audio?: boolean; highQualityAudio?: boolean }>).detail
      setSources(detail.sources)
      setSelectedSource(null)
      const s = useSettingsStore.getState()
      setResolution(s.screenShareResolution)
      setFps(s.screenShareFps)
      setIncludeAudio(Boolean(detail.audio))
      setHighQualityAudio(detail.highQualityAudio ?? s.screenShareHighQualityAudio)
      setOpen(true)
    }
    window.addEventListener('voice:pick-screen', handleEvent)
    return () => window.removeEventListener('voice:pick-screen', handleEvent)
  }, [])

  const setScreenShareResolution = useSettingsStore((st) => st.setScreenShareResolution)
  const setScreenShareFps = useSettingsStore((st) => st.setScreenShareFps)
  const setScreenShareHighQualityAudio = useSettingsStore((st) => st.setScreenShareHighQualityAudio)

  const handleStart = useCallback(() => {
    if (!selectedSource) return
    setScreenShareResolution(resolution)
    setScreenShareFps(fps)
    if (includeAudio) setScreenShareHighQualityAudio(highQualityAudio)
    setOpen(false)
    void publishScreenShare(selectedSource, {
      resolution,
      fps,
      audio: includeAudio,
      highQualityAudio: includeAudio && highQualityAudio
    })
  }, [
    selectedSource,
    resolution,
    fps,
    includeAudio,
    highQualityAudio,
    setScreenShareResolution,
    setScreenShareFps,
    setScreenShareHighQualityAudio
  ])

  if (!open || sources.length === 0) return null

  const screens = sources.filter((s) => s.id.startsWith('screen:'))
  const windows = sources.filter((s) => s.id.startsWith('window:'))

  return (
    <ModalOverlay onClose={() => setOpen(false)} zIndex="z-[200]" maxWidth="max-w-4xl" noPadding>
      <ModalHeader title={t('screenSharePicker.title')} onClose={() => setOpen(false)} closeLabel={tCommon('close')} />

        {/* Source selection */}
        <SimpleBar className="max-h-[400px] px-6 py-4">
          {screens.length > 0 && (
            <>
              <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">
                {t('screenSharePicker.screens')}
              </h3>
              <div className="mb-4 grid grid-cols-3 gap-3">
                {screens.map((s) => (
                  <SourceCard key={s.id} source={s} selected={selectedSource === s.id} onSelect={setSelectedSource} />
                ))}
              </div>
            </>
          )}

          {windows.length > 0 && (
            <>
              <h3 className="mb-2 text-xs font-semibold uppercase text-gray-400">
                {t('screenSharePicker.applicationWindows')}
              </h3>
              <div className="grid grid-cols-3 gap-3">
                {windows.map((s) => (
                  <SourceCard key={s.id} source={s} selected={selectedSource === s.id} onSelect={setSelectedSource} />
                ))}
              </div>
            </>
          )}
        </SimpleBar>

        {/* Quality options + Start button */}
        <div className="flex flex-col gap-3 border-t border-white/5 px-6 py-4">
          {includeAudio && (!isElectron || /win|linux/i.test(navigator.userAgent)) && (
            <div
              onClick={() => {
                const next = !highQualityAudio
                setHighQualityAudio(next)
                setScreenShareHighQualityAudio(next)
              }}
              className="flex w-full max-w-md cursor-pointer items-center gap-3 rounded-md bg-surface-darkest px-3 py-2 transition hover:bg-white/5"
            >
              <Toggle
                checked={highQualityAudio}
                onChange={(v) => {
                  setHighQualityAudio(v)
                  setScreenShareHighQualityAudio(v)
                }}
              />
              <div className="text-left">
                <span className="block text-xs font-medium text-gray-200">
                  {t('screenSharePicker.betterAudio')}
                </span>
                <span className="block text-[10px] text-gray-500">
                  {t('screenSharePicker.betterAudioHint')}
                </span>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-gray-400">{t('screenSharePicker.resolution')}</span>
            <div className="flex gap-1">
              {RESOLUTION_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setResolution(r)
                    setScreenShareResolution(r)
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    resolution === r ? 'bg-primary text-primary-text' : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
                  }`}
                >
                  {r === 'native' ? t('screenSharePicker.native') : r}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-gray-400">{t('screenSharePicker.fps')}</span>
            <div className="flex gap-1">
              {FPS_OPTIONS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setFps(f)
                    setScreenShareFps(f)
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    fps === f ? 'bg-primary text-primary-text' : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="ml-auto">
            <Button type="button" disabled={!selectedSource} onClick={handleStart}>
              {t('screenSharePicker.startSharing')}
            </Button>
          </div>
          </div>
        </div>
    </ModalOverlay>
  )
}

function SourceCard({
  source,
  selected,
  onSelect
}: {
  source: ScreenSource
  selected: boolean
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(source.id)}
      className={`group overflow-hidden rounded-lg border-2 bg-surface-darkest transition ${
        selected ? 'border-primary' : 'border-transparent hover:border-primary/50'
      }`}
    >
      <div className="aspect-video w-full overflow-hidden bg-black">
        <img src={source.thumbnail} alt={source.name} className="h-full w-full object-contain" />
      </div>
      <div className="flex items-center gap-2 px-2 py-1.5">
        {source.appIcon && <img src={source.appIcon} alt="" className="h-4 w-4" />}
        <span className={`truncate text-xs ${selected ? 'text-white' : 'text-gray-300 group-hover:text-white'}`}>
          {source.name}
        </span>
      </div>
    </button>
  )
}
