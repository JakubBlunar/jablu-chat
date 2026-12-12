import { Button } from './Button'

export type ModalFooterProps = {
  onCancel: () => void
  onConfirm: () => void
  cancelLabel?: string
  confirmLabel?: string
  loading?: boolean
  disabled?: boolean
  danger?: boolean
  /** Bordered action row for dialogs whose body is padded separately. */
  divided?: boolean
  className?: string
}

export function ModalFooter({
  onCancel,
  onConfirm,
  cancelLabel = 'Cancel',
  confirmLabel = 'Confirm',
  loading = false,
  disabled = false,
  danger = false,
  divided = false,
  className = '',
}: ModalFooterProps) {
  return (
    <div
      className={
        divided
          ? `flex justify-end gap-3 border-t border-white/5 px-6 py-4 ${className}`
          : `mt-6 flex justify-end gap-2 ${className}`
      }
    >
      <Button type="button" variant="secondary" onClick={onCancel} disabled={loading}>
        {cancelLabel}
      </Button>
      <Button
        type="button"
        variant={danger ? 'danger' : 'primary'}
        onClick={onConfirm}
        disabled={disabled}
        loading={loading}
      >
        {confirmLabel}
      </Button>
    </div>
  )
}
