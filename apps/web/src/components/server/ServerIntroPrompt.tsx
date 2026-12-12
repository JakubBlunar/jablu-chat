import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/InlineAlert'
import { Input } from '@/components/ui/Input'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { Textarea } from '@/components/ui/Textarea'
import { useStoredServerAvatar } from '@/lib/serverProfile'
import { useMemberStore, type Member } from '@/stores/member.store'
import { ServerAvatarField } from './ServerAvatarField'

export function ServerIntroPrompt({ member }: { member: Member }) {
  const { t } = useTranslation('nav')
  const [note, setNote] = useState(member.note ?? '')
  const [timezone, setTimezone] = useState(member.timezone ?? '')
  const [sentence, setSentence] = useState(member.sentence ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const serverAvatar = useStoredServerAvatar(member.serverId, member.userId, member.avatarUrl)
  const avatarUrl = serverAvatar || member.user.avatarUrl || null

  const save = async (dismissOnly: boolean) => {
    setSaving(true)
    setError(false)
    try {
      await useMemberStore.getState().saveServerProfile(member.serverId, member.userId, dismissOnly
        ? { introDismissed: true }
        : { note, timezone, sentence, introDismissed: true })
    } catch {
      setError(true)
      setSaving(false)
    }
  }

  return (
    <ModalOverlay onClose={() => void save(true)} zIndex="z-[80]" aria-label={t('introTitle')}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save(false)
        }}
      >
        <h2 className="text-lg font-semibold text-white">{t('introTitle')}</h2>
        <p className="text-sm text-gray-400">{t('introBody')}</p>
        {error && (
          <div role="alert">
            <InlineAlert variant="error">{t('profileSaveError')}</InlineAlert>
          </div>
        )}
        <ServerAvatarField
          serverId={member.serverId}
          userId={member.userId}
          username={member.user.username}
          avatarUrl={avatarUrl}
          removable={Boolean(serverAvatar)}
        />
        <Textarea
          id="intro-note"
          label={t('profileNote')}
          maxLength={280}
          rows={3}
          value={note}
          disabled={saving}
          onChange={(event) => setNote(event.target.value)}
        />
        <Input
          id="intro-timezone"
          label={t('profileTimezone')}
          maxLength={64}
          value={timezone}
          placeholder="Europe/Bratislava"
          disabled={saving}
          onChange={(event) => setTimezone(event.target.value)}
        />
        <Input
          id="intro-sentence"
          label={t('profileSentence')}
          maxLength={200}
          value={sentence}
          disabled={saving}
          onChange={(event) => setSentence(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={saving} onClick={() => void save(true)}>
            {t('introSkip')}
          </Button>
          <Button type="submit" loading={saving}>
            {t('profileSave')}
          </Button>
        </div>
      </form>
    </ModalOverlay>
  )
}
