import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalOverlay } from '@/components/ui/ModalOverlay'
import { Button, ColorDot, InlineAlert, Spinner } from '@/components/ui'
import { api } from '@/lib/api'
import { withLocalErrors } from '@/lib/api/localErrors'
import { useAuthStore } from '@/stores/auth.store'
import { useMemberStore } from '@/stores/member.store'
import { useServerStore } from '@/stores/server.store'

type AvailableRole = { id: string; name: string; color: string | null }

export function RolePickerModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('server')
  const userId = useAuthStore((s) => s.user?.id)
  const serverId = useServerStore((s) => s.currentServerId)
  const myMember = useMemberStore((s) =>
    s.members.find((m) => m.userId === userId && m.serverId === serverId)
  )

  const [availableRoles, setAvailableRoles] = useState<AvailableRole[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const myRoles = (myMember?.roles ?? []).filter((r) => !r.isDefault)

  const fetchRoles = useCallback(async () => {
    if (!serverId) return
    setLoading(true)
    setError('')
    try {
      const roles = await withLocalErrors(() => api.getSelfAssignableRoles(serverId))
      setAvailableRoles(roles)
      const currentSelfIds = new Set(
        myRoles.filter((r) => r.selfAssignable).map((r) => r.id)
      )
      setSelectedIds(currentSelfIds)
    } catch {
      setError(t('rolePicker.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [serverId, t])

  useEffect(() => { void fetchRoles() }, [fetchRoles])

  const toggleRole = (roleId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(roleId)) next.delete(roleId)
      else next.add(roleId)
      return next
    })
  }

  const handleSave = async () => {
    if (!serverId) return
    setSaving(true)
    setError('')
    try {
      await withLocalErrors(() => api.changeSelfRoles(serverId, Array.from(selectedIds)))
      await useMemberStore.getState().fetchMembers(serverId)
      onClose()
    } catch {
      setError(t('rolePicker.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalOverlay onClose={onClose} maxWidth="max-w-sm">
      <h2 className="mb-1 text-lg font-semibold text-white">{t('rolePicker.title')}</h2>
      <p className="mb-4 text-sm text-gray-400">{t('rolePicker.description')}</p>

      {error && (
        <InlineAlert variant="error" prominent role="alert" className="mb-3">
          {error}
        </InlineAlert>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Spinner size="md" />
        </div>
      ) : availableRoles.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">
          {t('rolePicker.empty')}
        </p>
      ) : (
        <div className="mb-4 max-h-64 space-y-1 overflow-y-auto">
          {availableRoles.map((role) => {
            const checked = selectedIds.has(role.id)
            return (
              <button
                key={role.id}
                type="button"
                disabled={saving}
                onClick={() => toggleRole(role.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition hover:bg-white/5 disabled:opacity-50 ${
                  checked ? 'bg-primary/10 text-white' : 'text-gray-300'
                }`}
              >
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition ${
                  checked ? 'border-primary bg-primary' : 'border-gray-600'
                }`}>
                  {checked && (
                    <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                      <path d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </span>
                <ColorDot color={role.color} />
                <span className="truncate font-medium">{role.name}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
        {availableRoles.length > 0 && (
          <Button type="button" onClick={() => void handleSave()} loading={saving}>
            {t('actions.save')}
          </Button>
        )}
      </div>
    </ModalOverlay>
  )
}
