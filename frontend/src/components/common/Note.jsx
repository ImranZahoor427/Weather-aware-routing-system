import { Info } from 'lucide-react'

export default function Note({ children, className = '' }) {
  return (
    <p
      className={`flex gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink ${className}`}
      data-note
    >
      <Info className="mt-px size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span>
        <strong className="font-semibold">Note:</strong> {children}
      </span>
    </p>
  )
}
