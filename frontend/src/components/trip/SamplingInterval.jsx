import { useId } from 'react'
import { SAMPLING_INTERVALS_MILES } from '../../constants/appConfig'
import { FieldMessage } from '../common/Input'

export default function SamplingInterval({
  value,
  onChange,
  error,
  label = 'Sampling interval',
  hint = 'Choose how frequently weather will be evaluated along your route.',
}) {
  const id = useId()
  return (
    <fieldset aria-describedby={`${id}-message`}>
      <legend className="mb-1.5 text-sm font-medium text-ink">{label}</legend>
      <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-surface-2 p-1">
        {SAMPLING_INTERVALS_MILES.map((miles) => (
          <label
            key={miles}
            className="relative flex min-h-11 cursor-pointer items-center justify-center rounded-md text-sm font-medium text-muted transition-colors has-checked:bg-surface has-checked:text-primary has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-primary hover:text-ink"
          >
            <input
              type="radio"
              name={`${id}-interval`}
              value={miles}
              checked={value === miles}
              onChange={() => onChange(miles)}
              className="sr-only"
            />
            {miles} mi
          </label>
        ))}
      </div>
      <FieldMessage id={`${id}-message`} error={error} hint={hint} />
    </fieldset>
  )
}
