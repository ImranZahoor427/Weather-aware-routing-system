import { FlaskConical } from 'lucide-react'

export default function DemoBadge({ className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold tracking-wide text-amber-900 uppercase ring-1 ring-amber-600/30 ring-inset ${className}`}
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      Demo Data
    </span>
  )
}
