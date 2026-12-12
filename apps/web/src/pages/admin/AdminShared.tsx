import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

export function ConfirmDeleteBtn({
  id,
  confirmId,
  deletingId,
  onConfirm,
  onCancel,
  onDelete,
  label = 'Delete'
}: {
  id: string
  confirmId: string | null
  deletingId: string | null
  onConfirm: () => void
  onCancel: () => void
  onDelete: () => void
  label?: string
}) {
  const open = confirmId === id
  const busy = deletingId === id
  return (
    <>
      <Button type="button" variant="dangerQuiet" size="sm" onClick={onConfirm}>
        {label}
      </Button>
      {open && (
        <ConfirmDialog
          title={label}
          description="This cannot be undone."
          confirmLabel={busy ? 'Deleting…' : 'Confirm'}
          onConfirm={onDelete}
          onCancel={onCancel}
          busy={busy}
        />
      )}
    </>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg bg-surface-dark p-8 text-center text-gray-400 ring-1 ring-white/10">{children}</div>
}
