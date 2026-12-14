import { MapPin } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { formatEtaParts } from '../../utils/dateTime'
import { formatCheckpointMiles } from '../../utils/formatDistance'
import { formatRateValue, formatWindValue, weatherReason } from '../../utils/formatWeather'
import { checkpointRisk } from '../../utils/riskData'
import RiskBadge from '../risk/RiskBadge'
import WeatherAvailability from '../weather/WeatherAvailability'
import WeatherIcon from '../weather/WeatherIcon'
import { checkpointName, checkpointShortName } from './checkpointLabels'

function ValueCell({ value }) {
  return (
    <td className="border-b border-line px-1.5 py-1.5 text-right whitespace-nowrap tabular-nums">
      {value === null ? (
        <span className="text-muted">
          <span aria-hidden="true">—</span>
          <span className="sr-only">not available</span>
        </span>
      ) : (
        <span className="text-ink">{value}</span>
      )}
    </td>
  )
}

export default function CheckpointTable({ checkpoints, selectedId, onSelect, timeZone, routeLabel, busy }) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container || !selectedId) return
    const row = container.querySelector(`[data-checkpoint-id="${CSS.escape(selectedId)}"]`)
    if (!row) return
    const header = container.querySelector('thead')?.offsetHeight ?? 0
    const top = row.offsetTop - header
    const bottom = row.offsetTop + row.offsetHeight
    if (top < container.scrollTop) container.scrollTop = top
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
  }, [selectedId])

  return (
    <div
      ref={containerRef}
      className={`relative max-h-[26rem] overflow-auto rounded-xl border border-line bg-surface lg:max-h-[calc(100svh-30rem)] lg:min-h-64 ${
        busy ? 'opacity-60' : ''
      }`}
      aria-busy={busy || undefined}
    >
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">
          Checkpoints for {routeLabel}. Select a checkpoint to show it on the map.
        </caption>
        <thead className="sticky top-0 z-10 bg-surface-2 text-left text-xs text-muted">
          <tr>
            <th scope="col" className="border-b border-line px-1.5 py-2 font-medium">Checkpoint</th>
            <th scope="col" className="border-b border-line px-1.5 py-2 text-right font-medium">Distance</th>
            <th scope="col" className="border-b border-line px-1.5 py-2 font-medium">ETA</th>
            <th scope="col" className="border-b border-line px-1.5 py-2 text-right font-medium">
              Wind <span className="block font-normal">mph</span>
            </th>
            <th scope="col" className="border-b border-line px-1.5 py-2 text-right font-medium">
              Rain <span className="block font-normal">in/hr</span>
            </th>
            <th scope="col" className="border-b border-line px-1.5 py-2 text-right font-medium">
              Snow <span className="block font-normal">in/hr</span>
            </th>
            <th scope="col" className="border-b border-line px-1.5 py-2 font-medium">Risk</th>
            <th scope="col" className="border-b border-line px-1.5 py-2 font-medium">Forecast status</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.map((checkpoint) => {
            const selected = checkpoint.id === selectedId
            const eta = formatEtaParts(checkpoint.eta, timeZone)
            const weather = checkpoint.weather
            const reason = weatherReason(weather)
            const risk = checkpointRisk(checkpoint)
            return (
              <tr
                key={checkpoint.id}
                data-checkpoint-id={checkpoint.id}
                onClick={() => onSelect(selected ? null : checkpoint.id)}
                className={`cursor-pointer ${selected ? 'bg-primary/10' : 'hover:bg-app'}`}
              >
                <th
                  scope="row"
                  className={`border-b border-line px-1.5 py-1.5 text-left font-normal ${
                    selected ? 'shadow-[inset_3px_0_0_var(--color-primary)]' : ''
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${checkpointName(checkpoint)}${selected ? ', selected' : ''}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onSelect(selected ? null : checkpoint.id)
                    }}
                    className={`inline-flex min-h-9 min-w-11 items-center gap-1.5 rounded-md px-1.5 tabular-nums focus-visible:outline-2 focus-visible:outline-primary ${
                      selected ? 'font-semibold text-primary' : 'text-ink'
                    }`}
                  >
                    {selected && <MapPin className="size-3.5" aria-hidden="true" />}
                    {checkpointShortName(checkpoint)}
                  </button>
                </th>
                <td className="border-b border-line px-1.5 py-1.5 text-right whitespace-nowrap text-ink tabular-nums">
                  {formatCheckpointMiles(checkpoint.distance_from_start_miles)}
                </td>
                <td className="border-b border-line px-1.5 py-1.5 whitespace-nowrap">
                  {eta ? (
                    <>
                      <span className="block font-medium text-ink tabular-nums">
                        {eta.time} <span className="text-xs font-normal text-muted">{eta.zone}</span>
                      </span>
                      <span className="block text-xs text-muted">{eta.date}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <ValueCell value={formatWindValue(weather?.wind_speed_mph)} />
                <ValueCell value={formatRateValue(weather?.rain_rate_in_per_hour)} />
                <ValueCell value={formatRateValue(weather?.snowfall_rate_in_per_hour)} />
                <td className="border-b border-line px-1.5 py-1.5" title={risk?.reasons.join(' ') || undefined}>
                  <RiskBadge level={risk?.level} notEvaluated={!risk} size="xs" />
                  {risk?.reasons.length > 0 && <span className="sr-only">. {risk.reasons.join(' ')}</span>}
                </td>
                <td className="border-b border-line px-1.5 py-1.5">
                  <span className="flex items-center gap-1" title={reason ?? undefined}>
                    {weather?.condition && <WeatherIcon condition={weather.condition} className="size-4 shrink-0 text-slate-600" />}
                    <WeatherAvailability status={checkpoint.weather_status} wrap />
                  </span>
                  {reason && <span className="sr-only">{reason}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
