import { ArrowDownUp, ArrowRight, MapPin, Navigation, RotateCcw, Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { timeZoneAt } from '../../utils/timeZoneLookup'
import Button from '../common/Button'
import DepartureDateTime from './DepartureDateTime'
import LoadWeightInput from './LoadWeightInput'
import LocationAutocomplete from './LocationAutocomplete'
import SamplingInterval from './SamplingInterval'
import { resolveDeparture } from './tripFormModel'

export default function TripForm({ form, onChange, errors, onSubmit, submitting, alert, onShowResults, onReset, hasTrip = false }) {
  const update = (patch) => onChange({ ...form, ...patch })
  const latest = useRef({ form, onChange })
  useEffect(() => {
    latest.current = { form, onChange }
  })

  const origin = form.origin.location
  const originKey = origin ? `${origin.latitude},${origin.longitude}` : null
  const previousOriginKey = useRef(originKey)
  useEffect(() => {
    if (originKey === previousOriginKey.current) return
    previousOriginKey.current = originKey
    if (!originKey || form.departure.zoneSource === 'manual') return
    let cancelled = false
    const [latitude, longitude] = originKey.split(',').map(Number)
    timeZoneAt(latitude, longitude).then((zone) => {
      const current = latest.current.form
      const still = current.origin.location
      if (cancelled || !zone || !still || `${still.latitude},${still.longitude}` !== originKey) return
      if (current.departure.zoneSource === 'manual') return
      if (current.departure.timeZone === zone && current.departure.zoneSource === 'origin') return
      latest.current.onChange({
        ...current,
        departure: { ...current.departure, timeZone: zone, zoneSource: 'origin', ambiguityChoice: null },
      })
    })
    return () => {
      cancelled = true
    }
  }, [originKey, form.departure.zoneSource])

  return (
    <form
      noValidate
      aria-label="Trip details"
      onSubmit={(event) => {
        event.preventDefault()
        if (!submitting) onSubmit()
      }}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-3">
        <LocationAutocomplete
          id="origin"
          label="Origin"
          icon={MapPin}
          placeholder="Search a city, address or postal code"
          value={form.origin}
          onChange={(origin) => update({ origin })}
          error={errors.origin}
        />
        <div className="-my-1 flex justify-end">
          <button
            type="button"
            onClick={() => update({ origin: form.destination, destination: form.origin })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs sm:min-h-9 font-medium text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ArrowDownUp className="size-3.5" aria-hidden="true" />
            Swap origin and destination
          </button>
        </div>
        <LocationAutocomplete
          id="destination"
          label="Destination"
          icon={Navigation}
          placeholder="Search a city, address or postal code"
          value={form.destination}
          onChange={(destination) => update({ destination })}
          error={errors.destination}
        />
      </div>

      <DepartureDateTime
        id="departure"
        value={form.departure}
        onChange={(departure) => update({ departure })}
        resolution={resolveDeparture(form.departure)}
        error={errors.departure}
      />

      <LoadWeightInput value={form.loadWeight} onChange={(loadWeight) => update({ loadWeight })} error={errors.loadWeight} />

      <SamplingInterval
        value={form.samplingInterval}
        onChange={(samplingInterval) => update({ samplingInterval })}
        error={errors.samplingInterval}
      />

      {alert}

      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" loading={submitting} className="w-full">
          {!submitting && <Search className="size-5" aria-hidden="true" />}
          {submitting ? 'Finding routes…' : 'Find Routes'}
        </Button>
        {onShowResults && (
          <Button variant="outline" className="w-full" onClick={onShowResults}>
            Back to route options
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
        )}
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            disabled={submitting}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 self-center rounded-md px-3 text-sm font-medium text-muted hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            {hasTrip ? 'Start new trip' : 'Reset form'}
          </button>
        )}
      </div>
    </form>
  )
}
