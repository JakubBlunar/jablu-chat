import { cn } from '@/lib/cn'

export type SegmentedOption<T extends string | number> = {
  value: T
  label: React.ReactNode
}

export function SegmentedControl<T extends string | number>({
  value,
  options,
  onChange,
  label,
  size = 'md',
}: {
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (value: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex', size === 'sm' ? 'gap-1' : 'gap-2')}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-md font-medium transition',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'flex-1 px-3 py-2 text-sm',
              selected ? 'bg-primary text-primary-text' : 'bg-surface-darkest text-gray-300 hover:bg-white/10'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
