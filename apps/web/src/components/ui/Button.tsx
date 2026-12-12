import { forwardRef } from 'react'
import { cn } from '@/lib/cn'
import { Spinner } from './Spinner'

const base =
  'inline-flex items-center justify-center font-medium transition disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap'

const variants = {
  primary:
    'bg-primary text-primary-text hover:bg-primary-hover',
  secondary:
    'text-gray-300 hover:bg-white/5 hover:text-white',
  danger:
    'bg-red-600 text-on-solid hover:bg-red-700',
  ghost:
    'text-gray-300 hover:bg-white/10 hover:text-white',
  dangerQuiet: 'text-red-400 hover:bg-red-500/10 hover:text-red-300',
} as const

const sizes = {
  xs: 'h-7 rounded px-3 text-xs',
  sm: 'h-8 rounded-md px-3 text-sm',
  md: 'h-9 rounded-md px-4 text-sm',
  lg: 'h-10 rounded-md px-4 text-sm font-semibold',
} as const

export type ButtonProps = {
  variant?: keyof typeof variants
  size?: keyof typeof sizes
  loading?: boolean
  fullWidth?: boolean
} & React.ButtonHTMLAttributes<HTMLButtonElement>

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, fullWidth, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(base, variants[variant], sizes[size], fullWidth && 'w-full', className)}
      {...rest}
    >
      {loading ? (
        <>
          <Spinner size="sm" tone="current" className="mr-2 shrink-0" />
          {children}
        </>
      ) : (
        children
      )}
    </button>
  )
})
