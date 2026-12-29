import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/InlineAlert'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { api } from '@/lib/api'
import { withLocalErrors } from '@/lib/api/localErrors'
import { userFacingErrorMessage } from '@/lib/apiErrorMessages'
import { EMPTY_SAVED_REPLIES, useSavedRepliesStore, type SavedReply } from '@/stores/savedReplies.store'

export function SavedRepliesTab({ serverId }: { serverId: string }) {
  const { t } = useTranslation('server-settings')
  const replies = useSavedRepliesStore((s) => (s.serverId === serverId ? s.replies : EMPTY_SAVED_REPLIES))
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void useSavedRepliesStore.getState().load(serverId)
  }, [serverId])

  const reset = () => {
    setName('')
    setBody('')
    setEditingId(null)
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const next = await withLocalErrors(() =>
        editingId
          ? api.updateSavedReply(serverId, editingId, { name, body })
          : api.createSavedReply(serverId, { name, body })
      )
      const current = useSavedRepliesStore.getState()
      const list = current.serverId === serverId ? current.replies : []
      const without = list.filter((reply) => reply.id !== next.id)
      useSavedRepliesStore.getState().setReplies(
        serverId,
        [...without, next].sort((a, b) => a.name.localeCompare(b.name))
      )
      reset()
    } catch (err) {
      setError(userFacingErrorMessage(err, t('replies.error')))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (reply: SavedReply) => {
    setError(null)
    try {
      await withLocalErrors(() => api.deleteSavedReply(serverId, reply.id))
      const current = useSavedRepliesStore.getState().replies.filter((item) => item.id !== reply.id)
      useSavedRepliesStore.getState().setReplies(serverId, current)
      if (editingId === reply.id) reset()
    } catch (err) {
      setError(userFacingErrorMessage(err, t('replies.error')))
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-semibold text-white">{t('replies.title')}</h3>
        <p className="mt-1 text-sm text-gray-400">{t('replies.hint')}</p>
      </div>
      {error && (
        <div role="alert">
          <InlineAlert variant="error">{error}</InlineAlert>
        </div>
      )}
      {replies.length === 0 && <p className="text-sm text-gray-500">{t('replies.empty')}</p>}
      <ul className="space-y-2">
        {replies.map((reply) => (
          <li key={reply.id} className="rounded-md bg-white/5 px-3 py-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">/{reply.name}</p>
                <p className="truncate text-xs text-gray-400">{reply.body}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className="text-xs text-gray-400 hover:text-white"
                  onClick={() => {
                    setEditingId(reply.id)
                    setName(reply.name)
                    setBody(reply.body)
                  }}
                >
                  {t('replies.edit')}
                </button>
                <button type="button" className="text-xs text-red-400 hover:text-red-300" onClick={() => void remove(reply)}>
                  {t('actions.delete')}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <Input
          id="saved-reply-name"
          label={t('replies.name')}
          maxLength={32}
          value={name}
          disabled={saving}
          placeholder="meeting"
          onChange={(event) => setName(event.target.value)}
        />
        <Textarea
          id="saved-reply-body"
          label={t('replies.body')}
          maxLength={2000}
          rows={4}
          value={body}
          disabled={saving}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          {editingId && (
            <Button type="button" variant="secondary" disabled={saving} onClick={reset}>
              {t('actions.cancel')}
            </Button>
          )}
          <Button type="submit" loading={saving} disabled={!name.trim() || !body.trim()}>
            {editingId ? t('actions.save') : t('replies.add')}
          </Button>
        </div>
      </form>
    </div>
  )
}
