import { Select } from '@/components/ui/Select'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ACCENT_OPTIONS } from '@/lib/accent'
import { APP_LOCALES, LOCALE_LABELS, type AppLocale } from '@/i18n/locales'
import { FONT_SCALES, type FontScale, useSettingsStore } from '@/stores/settings.store'
import { useAuthStore } from '@/stores/auth.store'
import { TranslationPreferenceSection } from '@/components/settings/sections/TranslationPreferenceSection'
import type { ThemePreference } from '@/hooks/useTheme'

export function AppearanceSection() {
  const { t } = useTranslation('settings')
  const theme = useSettingsStore((s) => s.theme)
  const decorations = useSettingsStore((s) => s.decorations)
  const setDecorations = useSettingsStore((s) => s.setDecorations)
  const setTheme = useSettingsStore((s) => s.setTheme)
  const [localeSaving, setLocaleSaving] = useState(false)
  const [localeSaveFailed, setLocaleSaveFailed] = useState(false)
  const accent = useSettingsStore((s) => s.accent)
  const setAccent = useSettingsStore((s) => s.setAccent)
  const locale = useSettingsStore((s) => s.locale)
  const setLocale = useSettingsStore((s) => s.setLocale)
  const updateAccountLocale = useAuthStore((s) => s.updateLocale)
  const compactPreviews = useSettingsStore((s) => s.compactPreviews)
  const setCompactPreviews = useSettingsStore((s) => s.setCompactPreviews)
  const fontScale = useSettingsStore((s) => s.fontScale)
  const setFontScale = useSettingsStore((s) => s.setFontScale)

  const changeLocale = async (nextLocale: AppLocale) => {
    const previousLocale = locale
    setLocaleSaveFailed(false)
    setLocale(nextLocale)
    if (!useAuthStore.getState().user) return

    setLocaleSaving(true)
    try {
      await updateAccountLocale(nextLocale)
    } catch {
      setLocaleSaveFailed(true)
      setLocale(useAuthStore.getState().user?.locale ?? previousLocale)
    } finally {
      setLocaleSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold text-white">{t('appearance.language')}</h2>
        <p className="mb-3 text-sm text-gray-400">{t('appearance.languageHint')}</p>
        <label htmlFor="jablu-locale-select" className="sr-only">
          {t('appearance.language')}
        </label>
        <Select
          id="jablu-locale-select"
          value={locale}
          disabled={localeSaving}
          onChange={(e) => void changeLocale(e.target.value as AppLocale)}
          wrapperClassName="max-w-xs"
        >
          {APP_LOCALES.map((code) => (
            <option key={code} value={code}>
              {LOCALE_LABELS[code]}
            </option>
          ))}
        </Select>
        {localeSaveFailed && (
          <p role="alert" className="mt-2 text-sm text-red-300">
            {t('appearance.languageSaveFailed')}
          </p>
        )}
      </div>

      <section className="border-t border-white/10 pt-6">
        <h2 className="mb-1 text-base font-semibold text-white">{t('appearance.textSize')}</h2>
        <p className="mb-3 text-sm text-gray-400">{t('appearance.textSizeHint')}</p>
        <label htmlFor="jablu-font-scale" className="sr-only">
          {t('appearance.textSize')}
        </label>
        <Select
          id="jablu-font-scale"
          value={fontScale}
          onChange={(event) => setFontScale(Number(event.target.value) as FontScale)}
          wrapperClassName="max-w-xs"
        >
          {FONT_SCALES.map((scale) => (
            <option key={scale} value={scale}>
              {scale}%{scale === 100 ? ` — ${t('appearance.defaultSize')}` : ''}
            </option>
          ))}
        </Select>
        <div className="mt-4 rounded-lg bg-surface-darkest p-4" aria-live="polite">
          <p className="text-base font-semibold text-white">{t('appearance.textPreview')}</p>
          <p className="mt-1 text-sm text-gray-300">{t('appearance.textPreviewBody')}</p>
          <p className="mt-2 text-xs text-gray-400">{t('appearance.textPreviewCaption')}</p>
        </div>
      </section>
      <TranslationPreferenceSection />
      <label className="flex min-h-11 cursor-pointer items-start gap-3 border-t border-white/10 pt-6">
        <input
          type="checkbox"
          checked={compactPreviews}
          onChange={(event) => setCompactPreviews(event.target.checked)}
          className="mt-1 h-5 w-5 shrink-0 accent-primary"
        />
        <span>
          <span className="block text-base font-semibold text-white">{t('appearance.compactPreviews')}</span>
          <span className="mt-1 block text-sm text-gray-400">{t('appearance.compactPreviewsHint')}</span>
        </span>
      </label>

      <div className="border-t border-white/10 pt-6">
        <h2 className="mb-1 text-base font-semibold text-white">{t('appearance.accentTitle')}</h2>
        <p className="mb-4 text-sm text-gray-400">{t('appearance.accentHint')}</p>

        <div className="flex flex-wrap gap-3">
          {ACCENT_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setAccent(opt.key)}
              className={`flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-sm font-medium transition ${
                accent === opt.key
                  ? 'ring-2 ring-white/30 bg-white/10 text-white'
                  : 'bg-surface-darkest text-gray-300 hover:bg-white/[0.06]'
              }`}
            >
              <span className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: opt.color }} />
              {t(`accentColors.${opt.key}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-white/10 pt-6">
        <h2 className="mb-1 text-base font-semibold text-white">{t('appearance.themeTitle')}</h2>
        <p className="mb-3 text-sm text-gray-400">{t('appearance.themeHint')}</p>
        <label htmlFor="jablu-theme" className="sr-only">{t('appearance.themeTitle')}</label>
        <Select
          id="jablu-theme"
          value={theme}
          onChange={(event) => setTheme(event.target.value as ThemePreference)}
          wrapperClassName="max-w-xs"
        >
          {(['system', 'light', 'dark'] as const).map((value) => (
            <option key={value} value={value}>{t(`appearance.theme_${value}`)}</option>
          ))}
        </Select>
      </div>
      <div className="border-t border-white/10 pt-6">
        <label htmlFor="jablu-decorations" className="mb-1 block text-base font-semibold text-white">
          {t('appearance.decorations')}
        </label>
        <p className="mb-3 text-sm text-gray-400">{t('appearance.decorationsHint')}</p>
        <Select id="jablu-decorations" value={decorations} wrapperClassName="max-w-xs"
          onChange={(event) => setDecorations(event.target.value as typeof decorations)}>
          {(['auto', 'subtle', 'off'] as const).map(value => (
            <option key={value} value={value}>{t(`appearance.decorations_${value}`)}</option>
          ))}
        </Select>
      </div>
    </div>
  )
}
