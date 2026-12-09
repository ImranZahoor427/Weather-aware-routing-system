import { CircleAlert } from 'lucide-react'
import { useId } from 'react'

export const FIELD_CLASS =
  'h-10 w-full rounded-lg border bg-surface text-sm text-ink placeholder:text-muted/80 ' +
  'focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary/30 ' +
  'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted'

export function FieldMessage({ id, error, hint }) {
  if (error) {
    return (
      <p id={id} className="mt-1.5 flex items-start gap-1 text-xs font-medium text-red-700">
        <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {error}
      </p>
    )
  }
  return hint ? (
    <p id={id} className="mt-1.5 text-xs text-muted">
      {hint}
    </p>
  ) : null
}

export default function Input({ label, error, hint, icon: Icon, id, className = '', ...props }) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const messageId = `${inputId}-message`

  return (
    <div className={className}>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        {Icon && (
          <Icon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
        )}
        <input
          id={inputId}
          className={`${FIELD_CLASS} ${Icon ? 'pr-3 pl-9' : 'px-3'} ${error ? 'border-red-600' : 'border-line'}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? messageId : undefined}
          {...props}
        />
      </div>
      <FieldMessage id={messageId} error={error} hint={hint} />
    </div>
  )
}
