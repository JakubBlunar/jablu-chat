import { cn } from '@/lib/cn'

const base =
  'inline-flex items-center justify-center rounded-full px-0.5 font-bold tabular-nums'

const variants = {
  danger: 'bg-red-500 text-on-solid',
  primary: 'bg-primary text-primary-text',
} as const

const sizes = {
  sm: 'h-[18px] min-w-[18px] text-[11px]',
  md: 'h-5 min-w-5 text-xs',
} as const

export type CountBadgeProps = {
  count: number
  variant?: keyof typeof variants
  size?: keyof typeof sizes
  max?: number
  className?: string
}

export function CountBadge({
  count,
  variant = 'danger',
  size = 'sm',
  max = 99,
  className,
}: CountBadgeProps) {
  if (count <= 0) return null
  const label = count > max ? `${max}+` : String(count)
  return (
    <span className={cn(base, variants[variant], sizes[size], className)}>
      <span className="leading-none">{label}</span>
    </span>
  )
}
