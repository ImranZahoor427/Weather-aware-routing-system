import { Info } from 'lucide-react'

const BOX = 'flex gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink'

// One note renders as "Note: text"; several (`items`) are grouped in one box as a "Notes" list.
export default function Note({ children, items, className = '' }) {
  const notes = (items ?? [children]).filter(Boolean)
  if (notes.length === 0) return null

  if (notes.length === 1) {
    return (
      <p className={`${BOX} ${className}`} data-note>
        <Info className="mt-px size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span>
          <strong className="font-semibold">Note:</strong> {notes[0]}
        </span>
      </p>
    )
  }

  return (
    <div className={`${BOX} ${className}`} data-note>
      <Info className="mt-px size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0">
        <strong className="font-semibold">Notes:</strong>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          {notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
