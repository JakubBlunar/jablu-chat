import type { Channel } from '@chat/shared'
import { hasPermission, Permission } from '@chat/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MarkdownContent } from '@/components/MarkdownContent'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { usePermissions } from '@/hooks/usePermissions'
import { api } from '@/lib/api'
import { withLocalErrors } from '@/lib/api/localErrors'
import { useChannelPermissionsStore } from '@/stores/channel-permissions.store'
import { useChannelStore } from '@/stores/channel.store'

export function ChannelNote({ channel }: { channel: Channel }) {
  const { t } = useTranslation('chat')
  const { has, isOwner } = usePermissions(channel.serverId)
  const channelBits = useChannelPermissionsStore((s) => s.permissionsMap[channel.id])
  const canEdit =
    isOwner ||
    (channelBits !== undefined
      ? hasPermission(channelBits, Permission.MANAGE_CHANNELS)
      : has(Permission.MANAGE_CHANNELS))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(channel.description ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const note = channel.description?.trim() ?? ''

  if (!note && !canEdit && !editing) return null

  const save = async (next: string) => {
    setSaving(true)
    setError(false)
    try {
      const description = next.trim() || null
      await withLocalErrors(() => api.updateChannel(channel.serverId, channel.id, { description }))
      const current = useChannelStore.getState().channels.find((item) => item.id === channel.id)
      if (current) useChannelStore.getState().updateChannel({ ...current, description })
      setEditing(false)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  if (editing || (!note && canEdit && editing)) {
    return (
      <form
        className="border-b border-black/20 bg-surface px-4 py-2"
        onSubmit={(event) => {
          event.preventDefault()
          void save(draft)
        }}
      >
        <Textarea
          id={`channel-note-${channel.id}`}
          label={t('channelNoteEdit')}
          maxLength={500}
          rows={2}
          value={draft}
          disabled={saving}
          placeholder={t('channelNotePlaceholder')}
          onChange={(event) => setDraft(event.target.value)}
        />
        {error && (
          <p role="alert" className="mt-1 text-xs text-red-400">
            {t('channelNoteError')}
          </p>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => setEditing(false)}>
            {t('editCancel')}
          </Button>
          {note && (
            <Button type="button" variant="secondary" size="sm" disabled={saving} onClick={() => void save('')}>
              {t('channelNoteClear')}
            </Button>
          )}
          <Button type="submit" size="sm" loading={saving}>
            {t('channelNoteSave')}
          </Button>
        </div>
      </form>
    )
  }

  if (!note) {
    return (
      <div className="border-b border-black/20 px-4 py-1.5">
        <button type="button" className="text-xs text-gray-500 hover:text-gray-300" onClick={() => {
          setDraft('')
          setEditing(true)
        }}>
          {t('channelNoteAdd')}
        </button>
      </div>
    )
  }

  return (
    <div className="border-b border-black/20 bg-surface px-4 py-2">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 text-sm text-gray-300">
          <MarkdownContent content={note} />
        </div>
        {canEdit && (
          <button
            type="button"
            className="shrink-0 text-xs text-gray-500 hover:text-gray-300"
            onClick={() => {
              setDraft(note)
              setEditing(true)
            }}
          >
            {t('channelNoteEdit')}
          </button>
        )}
      </div>
    </div>
  )
}
