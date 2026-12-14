import { Snowflake, Umbrella, Wind, X } from 'lucide-react'
import { getRiskLevel } from '../../constants/riskLevels'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { formatEtaParts } from '../../utils/dateTime'
import { formatCheckpointMiles } from '../../utils/formatDistance'
import { formatElapsed } from '../../utils/formatDuration'
import { formatRate, formatWind, weatherReason } from '../../utils/formatWeather'
import { checkpointRisk } from '../../utils/riskData'
import RiskBadge from '../risk/RiskBadge'
import { checkpointName } from '../routes/checkpointLabels'
import WeatherAttribution from '../weather/WeatherAttribution'
import WeatherAvailability from '../weather/WeatherAvailability'
import WeatherIcon from '../weather/WeatherIcon'
import WeatherMetric from '../weather/WeatherMetric'

const FULL_POPUP_QUERY = '(min-width: 1024px)'

function CompactValue({ value }) {
  return value ?? (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">not available</span>
    </>
  )
}

function RiskPanel({ checkpoint, compact }) {
  const risk = checkpointRisk(checkpoint)
  if (!risk) {
    return (
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">Risk</span>
        <RiskBadge notEvaluated size="xs" />
      </div>
    )
  }
  const reasons = compact ? risk.reasons.slice(0, 1) : risk.reasons
  const label = (level) => (level ? getRiskLevel(level).label : 'not available')
  const adjusted = risk.loadAdjustment && risk.windAdjustedLevel && risk.windAdjustedLevel !== risk.windLevel
  return (
    <div
      className="mt-2 rounded-r-lg border-l-4 bg-surface-2 py-1.5 pr-2 pl-2.5"
      style={{ borderLeftColor: getRiskLevel(risk.level).hex }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          Risk level
          {!compact && risk.score !== null && <span className="font-normal text-muted"> · score {risk.score} of 4</span>}
        </span>
        <RiskBadge level={risk.level} size="xs" />
      </div>
      {!compact && risk.knownLowerBound && (
        <p className="mt-0.5 text-slate-700">At least {label(risk.knownLowerBound)} from the measurements available.</p>
      )}
      {reasons.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-slate-700">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {!compact && (
        <>
          <p className="mt-1 text-slate-700">
            <span className="text-muted">By measure: </span>
            Wind {label(risk.windLevel)}
            {adjusted && ` → ${label(risk.windAdjustedLevel)}`} · Rain {label(risk.rainLevel)} · Snow {label(risk.snowLevel)}
          </p>
          <p className="text-slate-700">
            <span className="text-muted">Load adjustment: </span>
            {risk.loadAdjustment
              ? `${risk.loadAdjustment.rule ? `rule ${risk.loadAdjustment.rule}, ` : ''}wind ${label(risk.loadAdjustment.from)} → ${label(risk.loadAdjustment.to)}`
              : 'None'}
          </p>
        </>
      )}
    </div>
  )
}

export default function CheckpointPopup({ checkpoint, routeLabel, timeZone, onClose, variant = 'popup' }) {
  const wide = useMediaQuery(FULL_POPUP_QUERY)
  const sheet = variant === 'sheet'
  const full = wide || sheet
  const eta = formatEtaParts(checkpoint.eta, timeZone)
  const title = `${checkpointName(checkpoint)} · ${routeLabel}`
  const weather = checkpoint.weather
  const start = formatEtaParts(weather?.precipitation_interval_start, timeZone)
  const end = formatEtaParts(weather?.precipitation_interval_end, timeZone)
  const reason = weatherReason(weather)
  const wind = formatWind(weather?.wind_speed_mph)
  const rain = formatRate(weather?.rain_rate_in_per_hour)
  const snow = formatRate(weather?.snowfall_rate_in_per_hour)

  const header = (
    <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2 sm:px-3.5 lg:py-2.5">
      <div className="min-w-0 pt-1">
        <h3 className="font-semibold text-ink">{title}</h3>
        <p className="text-xs text-muted tabular-nums">
          {formatCheckpointMiles(checkpoint.distance_from_start_miles)} from origin
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close checkpoint details"
        className="-mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary sm:size-9"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  )

  if (!full) {
    return (
      <section aria-label={title} className="w-52 max-w-full text-[0.8125rem] sm:w-68 sm:text-sm">
        {header}
        <div className="px-3 pt-1.5 pb-2 text-xs sm:px-3.5">
          <p className="text-ink tabular-nums">
            <span className="text-muted">ETA </span>
            {eta ? `${eta.date}, ${eta.time} ${eta.zone}` : '—'}
          </p>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <h4 className="flex items-center gap-1 font-semibold text-ink">
              {weather?.condition && <WeatherIcon condition={weather.condition} className="size-4 text-slate-600" />}
              Weather
            </h4>
            <WeatherAvailability status={checkpoint.weather_status} />
          </div>
          <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 tabular-nums">
            <dt className="flex items-center gap-1 text-muted">
              <Wind className="size-3.5 text-primary" aria-hidden="true" />
              Wind
            </dt>
            <dd className="text-right font-medium text-ink">
              <CompactValue value={wind} />
            </dd>
            <dt className="flex items-center gap-1 text-muted">
              <Umbrella className="size-3.5 text-primary" aria-hidden="true" />
              Rain, hourly avg
            </dt>
            <dd className="text-right font-medium text-ink">
              <CompactValue value={rain} />
            </dd>
            <dt className="flex items-center gap-1 text-muted">
              <Snowflake className="size-3.5 text-primary" aria-hidden="true" />
              Snow, hourly avg
            </dt>
            <dd className="text-right font-medium text-ink">
              <CompactValue value={snow} />
            </dd>
          </dl>
          {reason && <p className="mt-1 text-slate-700">{reason}</p>}
          <RiskPanel checkpoint={checkpoint} compact />
        </div>
        {__DEMO_MODE__ && (
          <div className="border-t border-line px-3 py-0.5 sm:px-3.5">
            <WeatherAttribution />
          </div>
        )}
      </section>
    )
  }

  return (
    <section aria-label={title} className={sheet ? 'w-full text-sm' : 'w-68 max-w-full text-sm'}>
      {header}
      <div className="px-3.5 pt-2 pb-2.5 text-xs">
        <p className="text-ink tabular-nums">
          <span className="text-muted">ETA </span>
          {eta ? `${eta.date}, ${eta.time} ${eta.zone}` : '—'}
          <span className="text-muted"> · {formatElapsed(checkpoint.elapsed_seconds)} after departure</span>
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <h4 className="flex min-w-0 items-center gap-1.5 font-semibold text-ink">
            {weather?.condition && <WeatherIcon condition={weather.condition} className="size-4 shrink-0 text-slate-600" />}
            <span className="truncate">
              <span className="sr-only">Weather at arrival: </span>
              {weather?.condition?.description ?? 'Weather at arrival'}
            </span>
          </h4>
          <WeatherAvailability status={checkpoint.weather_status} />
        </div>
        <dl className="mt-1.5 grid grid-cols-3 gap-1">
          <WeatherMetric compact icon={Wind} label="Wind" value={wind} />
          <WeatherMetric compact icon={Umbrella} label="Rain" value={rain} />
          <WeatherMetric compact icon={Snowflake} label="Snow" value={snow} />
        </dl>
        {reason && <p className="mt-1.5 text-slate-700">{reason}</p>}
        <RiskPanel checkpoint={checkpoint} />
        <p className="mt-1.5 text-muted">
          {start && end
            ? `Rain and snow: hourly averages, ${start.time}–${end.time} ${end.zone}`
            : 'Rain and snow are hourly averages.'}
        </p>
      </div>
      {__DEMO_MODE__ && (
        <div className="border-t border-line px-3.5 py-1">
          <WeatherAttribution />
        </div>
      )}
    </section>
  )
}
