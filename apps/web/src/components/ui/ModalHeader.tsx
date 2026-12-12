import { cn } from '@/lib/cn'
import { CloseIcon } from './CloseIcon'
import { IconButton } from './IconButton'

export type ModalHeaderProps = {
  title: React.ReactNode
  onClose: () => void
  closeLabel: string
  className?: string
}

export function ModalHeader({ title, onClose, closeLabel, className }: ModalHeaderProps) {
  return (
    <div className={cn('flex items-center justify-between gap-3 border-b border-white/5 px-6 py-4', className)}>
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      <IconButton size="header" label={closeLabel} onClick={onClose}>
        <CloseIcon />
      </IconButton>
    </div>
  )
}
