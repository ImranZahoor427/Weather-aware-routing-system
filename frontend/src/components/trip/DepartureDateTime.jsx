import { CalendarDays, Clock, Globe } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { formatUtcOffset, getBrowserTimeZone, listTimeZones, offsetMinutesAt, shortZoneName } from '../../utils/dateTime'
import { FIELD_CLASS, FieldMessage } from '../common/Input'
import Select from '../common/Select'

export default function DepartureDateTime({ id: idProp, value, onChange, resolution, error }) {
  const generatedId = useId()
  const id = idProp ?? generatedId
  const [now] = useState(() => Date.now())
  const browserZone = getBrowserTimeZone()
  const zones = useMemo(() => listTimeZones([browserZone, value.timeZone]), [browserZone, value.timeZone])
  const options = useMemo(() => {
    return zones.map((zone) => ({
      value: zone,
      label: `${zone.replaceAll('_', ' ')} (${formatUtcOffset(offsetMinutesAt(now, zone))})${zone === browserZone ? ' · this device' : ''}`,
    }))
  }, [zones, browserZone, now])

  const messageId = `${id}-message`
  const zoneNow = `${shortZoneName(now, value.timeZone)}, ${formatUtcOffset(offsetMinutesAt(now, value.timeZone))}`
  const update = (patch) => onChange({ ...value, ...patch })

  return (
    <fieldset aria-describedby={messageId}>
      <legend className="mb-1.5 text-sm font-medium text-ink">Departure date and time</legend>
      <div className="grid grid-cols-2 gap-3">
        <div className="relative">
          <label htmlFor={`${id}-date`} className="sr-only">
            Departure date
          </label>
          <CalendarDays className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            id={`${id}-date`}
            type="date"
            required
            value={value.date}
            onChange={(event) => update({ date: event.target.value, ambiguityChoice: null })}
            aria-invalid={error ? true : undefined}
            className={`${FIELD_CLASS} h-11 pr-2 pl-9 ${error ? 'border-red-600' : 'border-line'}`}
          />
        </div>
        <div className="relative">
          <label htmlFor={`${id}-time`} className="sr-only">
            Departure time
          </label>
          <Clock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            id={`${id}-time`}
            type="time"
            required
            step={60}
            value={value.time}
            onChange={(event) => update({ time: event.target.value, ambiguityChoice: null })}
            aria-invalid={error ? true : undefined}
            className={`${FIELD_CLASS} h-11 pr-2 pl-9 ${error ? 'border-red-600' : 'border-line'}`}
          />
        </div>
      </div>

      <Select
        className="mt-3 [&_select]:h-11"
        label="Time zone"
        icon={Globe}
        options={options}
        value={value.timeZone}
        onChange={(event) => update({ timeZone: event.target.value, zoneSource: 'manual', ambiguityChoice: null })}
        hint={
          value.zoneSource === 'origin'
            ? `Set from your origin: ${value.timeZone.replaceAll('_', ' ')} (currently ${zoneNow}). Change it if needed.`
            : `Date and time are in ${value.timeZone.replaceAll('_', ' ')} (currently ${zoneNow}). Use the time zone at your origin.`
        }
      />

      {resolution?.status === 'ambiguous' && (
        <fieldset className="mt-3 rounded-lg border border-line bg-surface-2 p-3">
          <legend className="px-1 text-xs font-medium text-ink">
            This time occurs twice because clocks go back. Which one?
          </legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {resolution.candidates.map((candidate, index) => (
              <label key={candidate.offsetMinutes} className="flex min-h-11 items-center gap-2 text-sm text-ink sm:min-h-9">
                <input
                  type="radio"
                  name={`${id}-ambiguity`}
                  className="size-4 accent-primary"
                  checked={value.ambiguityChoice === candidate.offsetMinutes}
                  onChange={() => update({ ambiguityChoice: candidate.offsetMinutes })}
                />
                {index === 0 ? 'First' : 'Second'} ({shortZoneName(candidate.instantMs, value.timeZone)},{' '}
                {formatUtcOffset(candidate.offsetMinutes)})
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <FieldMessage id={messageId} error={error} />
    </fieldset>
  )
}
