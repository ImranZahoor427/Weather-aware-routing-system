import { ChevronDown, MapPin, Snowflake, Umbrella, Wind } from 'lucide-react'
import { useState } from 'react'
import { formatEtaParts } from '../../utils/dateTime'
import { formatCheckpointMiles } from '../../utils/formatDistance'
import { formatElapsed } from '../../utils/formatDuration'
import { formatRate, formatWind, weatherReason } from '../../utils/formatWeather'
import { checkpointRisk } from '../../utils/riskData'
import RiskBadge from '../risk/RiskBadge'
import WeatherAvailability from '../weather/WeatherAvailability'
import WeatherIcon from '../weather/WeatherIcon'
import { checkpointName } from './checkpointLabels'

function Measurement({ icon: Icon, label, value }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span className="sr-only">{label}:</span>
      {value ?? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">not available</span>
        </>
      )}
    </span>
  )
}

function hourRange(weather, timeZone) {
  const start = formatEtaParts(weather?.precipitation_interval_start, timeZone)
  const end = formatEtaParts(weather?.precipitation_interval_end, timeZone)
  return start && end ? `${start.time}–${end.time} ${end.zone}` : null
}

export default function CheckpointTimeline({ checkpoints, selectedId, onSelect, timeZone, routeLabel, busy }) {
  const [expanded, setExpanded] = useState(() => new Set())
  const toggle = (id) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <ol
      aria-label={`Checkpoints for ${routeLabel}`}
      aria-busy={busy || undefined}
      className={`relative flex flex-col gap-1.5 ${busy ? 'opacity-60' : ''}`}
    >
      {checkpoints.map((checkpoint, position) => {
        const selected = checkpoint.id === selectedId
        const eta = formatEtaParts(checkpoint.eta, timeZone)
        const last = position === checkpoints.length - 1
        const weather = checkpoint.weather
        const open = expanded.has(checkpoint.id)
        const detailsId = `${checkpoint.id}-weather-details`
        const reason = weatherReason(weather)
        const risk = checkpointRisk(checkpoint)
        return (
          <li key={checkpoint.id} className="relative pl-7">
            {!last && <span className="absolute top-5 -bottom-3.5 left-2.75 w-0.5 bg-line" aria-hidden="true" />}
            <span
              className={`absolute top-3.5 left-1 size-3.5 rounded-full border-2 ${
                selected ? 'border-primary bg-primary' : 'border-slate-400 bg-surface'
              }`}
              aria-hidden="true"
            />
            <div className={`rounded-lg border ${selected ? 'border-primary bg-primary/10' : 'border-line bg-surface'}`}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(selected ? null : checkpoint.id)}
                className="flex min-h-11 w-full flex-col rounded-lg px-3 pt-2 pb-1.5 text-left hover:bg-app/60 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className={`flex items-center gap-1.5 text-sm ${selected ? 'font-semibold text-primary' : 'font-medium text-ink'}`}>
                    {selected && <MapPin className="size-3.5" aria-hidden="true" />}
                    {checkpointName(checkpoint)}
                    {selected && <span className="sr-only">, selected</span>}
                  </span>
                  <span className="text-sm text-ink tabular-nums">{formatCheckpointMiles(checkpoint.distance_from_start_miles)}</span>
                </span>
                <span className="mt-0.5 text-xs text-muted tabular-nums">
                  {eta ? `ETA ${eta.date}, ${eta.time} ${eta.zone}` : 'ETA —'}
                </span>
                <span className="mt-1.5 flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink tabular-nums">
                  {weather?.condition && (
                    <WeatherIcon condition={weather.condition} className="size-4 shrink-0 text-slate-600" />
                  )}
                  <Measurement icon={Wind} label="Wind" value={formatWind(weather?.wind_speed_mph)} />
                  <Measurement icon={Umbrella} label="Rain" value={formatRate(weather?.rain_rate_in_per_hour)} />
                  <Measurement icon={Snowflake} label="Snowfall" value={formatRate(weather?.snowfall_rate_in_per_hour)} />
                </span>
              </button>
              <div className="flex items-center justify-between gap-2 px-3 pb-1.5">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <RiskBadge level={risk?.level} notEvaluated={!risk} size="xs" />
                  <WeatherAvailability status={checkpoint.weather_status} />
                </span>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={detailsId}
                  aria-label={`Details for ${checkpointName(checkpoint)}`}
                  onClick={() => toggle(checkpoint.id)}
                  className="-mr-2 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary hover:bg-app focus-visible:outline-2 focus-visible:outline-primary"
                >
                  Details
                  <ChevronDown className={`size-3.5 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
              </div>
              {open && (
                <dl
                  id={detailsId}
                  className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-line px-3 py-2 text-xs"
                >
                  <dt className="text-muted">Elapsed</dt>
                  <dd className="text-right text-ink tabular-nums">{formatElapsed(checkpoint.elapsed_seconds)}</dd>
                  <dt className="text-muted">Condition</dt>
                  <dd className="text-right text-ink">{weather?.condition?.description ?? 'Not available'}</dd>
                  <dt className="text-muted">Rain/snow hour</dt>
                  <dd className="text-right text-ink tabular-nums">{hourRange(weather, timeZone) ?? 'Not available'}</dd>
                  <dt className="text-muted">Wind</dt>
                  <dd className="text-right text-ink">
                    {weather?.wind_matching_method === 'linear_interpolation'
                      ? 'Interpolated between hours'
                      : weather?.wind_matching_method === 'exact_hour'
                        ? 'Forecast hour'
                        : 'Not available'}
                  </dd>
                  {risk?.reasons.length > 0 && (
                    <>
                      <dt className="text-muted">Risk</dt>
                      <dd className="text-right text-ink">{risk.reasons.join(' ')}</dd>
                    </>
                  )}
                  {reason && (
                    <>
                      <dt className="text-muted">Note</dt>
                      <dd className="text-right text-ink">{reason}</dd>
                    </>
                  )}
                </dl>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
