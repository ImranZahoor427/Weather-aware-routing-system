import { ChevronDown } from 'lucide-react'
import { useId } from 'react'
import { FIELD_CLASS, FieldMessage } from './Input'

export default function Select({ label, options, error, hint, icon: Icon, id, className = '', ...props }) {
  const generatedId = useId()
  const selectId = id ?? generatedId
  const messageId = `${selectId}-message`

  return (
    <div className={className}>
      <label htmlFor={selectId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        {Icon && (
          <Icon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
        )}
        <select
          id={selectId}
          className={`${FIELD_CLASS} appearance-none pr-9 ${Icon ? 'pl-9' : 'pl-3'} ${error ? 'border-red-600' : 'border-line'}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? messageId : undefined}
          {...props}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
      </div>
      <FieldMessage id={messageId} error={error} hint={hint} />
    </div>
  )
}
