import { CalendarClock, CloudAlert, RefreshCw } from 'lucide-react'
import { formatEtaParts } from '../../utils/dateTime'
import Button from '../common/Button'

const OUTSIDE = 'ETA_OUTSIDE_FORECAST_RANGE'
const USAGE = 'WEATHER_USAGE_LIMIT_REACHED'
const LOCATIONS = 'WEATHER_LOCATION_LIMIT'

function causes(routes) {
  const counts = { outside: 0, provider: 0, usage: 0, locations: 0, missing: 0 }
  for (const route of routes) {
    for (const checkpoint of route.checkpoints) {
      const weather = checkpoint.weather
      if (!weather || weather.status === 'available') continue
      if (weather.status === 'outside_forecast_range' || weather.error_code === OUTSIDE) counts.outside += 1
      else if (weather.status === 'provider_error') counts.provider += 1
      else if (weather.error_code === USAGE) counts.usage += 1
      else if (weather.error_code === LOCATIONS) counts.locations += 1
      else counts.missing += 1
    }
  }
  return counts
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

export default function WeatherWarning({ routes, horizonEnd, timeZone, onRetry, onChangeDeparture, busy = false }) {
  const analyzed = routes.filter((route) => route.checkpoints?.length && route.weather_coverage)
  const incomplete = analyzed.filter((route) => route.weather_analysis_status !== 'complete')
  if (incomplete.length === 0) return null

  const counts = causes(incomplete)
  const horizon = formatEtaParts(horizonEnd, timeZone)
  const single = routes.length === 1
  const route = incomplete[0]
  const { fully_evaluated: full, total_checkpoints: total } = route.weather_coverage ?? {}
  const canRetry = Boolean(onRetry) && (counts.provider > 0 || counts.usage > 0)

  return (
    <section
      aria-labelledby="weather-warning-heading"
      className="flex gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800"
    >
      <CloudAlert className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 id="weather-warning-heading" className="font-semibold text-ink">
          {single
            ? full === 0
              ? 'Weather forecasts are not available for this route'
              : 'Weather forecasts are incomplete for this route'
            : incomplete.every((item) => item.weather_coverage.fully_evaluated === 0)
              ? 'Weather forecasts are not available for these routes'
              : 'Weather forecasts are incomplete for some routes'}
        </h2>
        {single ? (
          <p className="mt-1">
            Weather forecasts are available for {full} of {total} checkpoints.
            {full < total && ' Some route conditions could not be evaluated.'}
          </p>
        ) : (
          <ul className="mt-1 list-disc pl-5">
            {incomplete.map((item) => (
              <li key={item.id}>
                {item.label}: forecasts for {item.weather_coverage.fully_evaluated} of{' '}
                {item.weather_coverage.total_checkpoints} checkpoints
              </li>
            ))}
          </ul>
        )}
        {counts.outside > 0 && (
          <p className="mt-2">
            Weather forecasts are not available for the entire trip at the selected departure time
            {horizon ? `: forecasts reach ${horizon.date}, ${horizon.time} ${horizon.zone}` : ''} (
            {plural(counts.outside, 'checkpoint')} affected).
          </p>
        )}
        {counts.provider > 0 && (
          <p className="mt-2">The weather service could not be reached for {plural(counts.provider, 'checkpoint')}.</p>
        )}
        {counts.usage > 0 && (
          <p className="mt-2">
            The weather service&apos;s usage limit for this server was reached ({plural(counts.usage, 'checkpoint')}{' '}
            without forecasts). Try again later.
          </p>
        )}
        {counts.locations > 0 && (
          <p className="mt-2">
            This trip has more checkpoint locations than are fetched at once: {plural(counts.locations, 'checkpoint')}{' '}
            have no forecast. A larger checkpoint interval needs fewer forecasts.
          </p>
        )}
        {counts.missing > 0 && (
          <p className="mt-2">The forecast had no value for some measurements at {plural(counts.missing, 'checkpoint')}.</p>
        )}
        {(canRetry || (counts.outside > 0 && onChangeDeparture)) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {canRetry && (
              <Button variant="outline" onClick={onRetry} loading={busy} disabled={busy}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Retry weather
              </Button>
            )}
            {counts.outside > 0 && onChangeDeparture && (
              <Button variant="outline" onClick={onChangeDeparture} disabled={busy}>
                <CalendarClock className="size-4" aria-hidden="true" />
                Change departure time
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
