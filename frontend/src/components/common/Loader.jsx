import { LoaderCircle } from 'lucide-react'

export default function Loader({ label = 'Loading…', className = '' }) {
  return (
    <div className={`flex items-center gap-2 text-sm text-muted ${className}`} role="status" aria-live="polite">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}
