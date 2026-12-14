import { LoaderCircle } from 'lucide-react'

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ' +
  'aria-disabled:pointer-events-none aria-disabled:opacity-60'

const VARIANTS = {
  primary: 'bg-primary text-white shadow-sm hover:bg-primary-hover focus-visible:outline-primary',
  secondary: 'bg-surface-2 text-ink hover:bg-line focus-visible:outline-primary',
  outline: 'border border-line bg-surface text-ink hover:bg-app focus-visible:outline-primary',
  'outline-inverse': 'border border-white/40 text-white hover:bg-white/10 focus-visible:outline-white',
}

const SIZES = {
  sm: 'min-h-11 px-3 text-sm sm:min-h-9',
  md: 'min-h-11 px-4 text-sm sm:min-h-10',
  lg: 'h-12 px-6 text-base',
}

export default function Button({
  as: Component = 'button',
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const inactive = disabled || loading
  const elementProps =
    Component === 'button' ? { type, disabled: inactive } : { 'aria-disabled': inactive || undefined }

  return (
    <Component
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      aria-busy={loading || undefined}
      {...elementProps}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
      {children}
    </Component>
  )
}
