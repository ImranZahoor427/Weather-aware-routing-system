import { Info } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

export default function InfoTip({ label, children, align = 'end' }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef(null)
  const buttonRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <span ref={rootRef} className="relative inline-flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className="-my-2.5 inline-flex size-11 items-center justify-center rounded-full text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-primary sm:-my-1.5 sm:size-8"
      >
        <Info className="size-4" aria-hidden="true" />
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className={`absolute top-full z-30 mt-1 w-64 max-w-[calc(100vw-2.5rem)] rounded-lg border border-line bg-surface p-2.5 text-xs leading-relaxed font-normal text-slate-700 shadow-lg ${
            align === 'start' ? 'left-0' : 'right-0'
          }`}
        >
          {children}
        </span>
      )}
    </span>
  )
}
