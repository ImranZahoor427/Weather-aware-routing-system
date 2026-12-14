import { ChevronDown, CloudOff, Eye, EyeOff, Info, RefreshCw } from 'lucide-react'
import { useId } from 'react'
import { getRiskLevel, RISK_LEVEL_ORDER } from '../../constants/riskLevels'
import { weatherMode, WEATHER_LAYER_MODES } from '../../constants/weatherLayers'
import { retryAfterSeconds } from '../../services/api'
import { formatEtaParts } from '../../utils/dateTime'
import { describeRiskHour, forecastTimeLabel, heatmapValues, pickValues, summarizeHour } from '../../utils/heatmapData'
import Button from '../common/Button'
import ErrorState from '../common/ErrorState'
import InfoTip from '../common/InfoTip'
import Loader from '../common/Loader'
import ForecastTimeline from './ForecastTimeline'
import WeatherAttribution from './WeatherAttribution'

const SEGMENT =
  'relative flex min-h-11 cursor-pointer items-center justify-center rounded-md px-2 text-center text-sm font-medium text-muted transition-colors has-checked:bg-surface has-checked:text-primary has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-primary has-disabled:cursor-not-allowed hover:text-ink sm:min-h-10'

function ModeSelector({ value, onChange, disabled }) {
  const id = useId()
  return (
    <fieldset disabled={disabled} className="@container">
      <legend className="mb-1.5 text-sm font-medium text-ink">Weather layer</legend>
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface-2 p-1 @lg:grid-cols-4">
        {WEATHER_LAYER_MODES.map((mode) => (
          <label key={mode.id} className={SEGMENT}>
            <input
              type="radio"
              name={`${id}-mode`}
              value={mode.id}
              checked={value === mode.id}
              onChange={() => onChange(mode.id)}
              className="sr-only"
            />
            {mode.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function ScopeSelector({ value, onChange, routeLabel, disabled }) {
  const id = useId()
  const options = [
    { id: 'route', label: routeLabel ?? 'Selected route' },
    { id: 'all', label: 'All routes' },
  ]
  return (
    <fieldset disabled={disabled} className="mt-3">
      <legend className="mb-1.5 text-sm font-medium text-ink">Show weather for</legend>
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface-2 p-1">
        {options.map((option) => (
          <label key={option.id} className={SEGMENT}>
            <input
              type="radio"
              name={`${id}-scope`}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const OVERVIEW_TITLES = {
  risk: 'Weather Risk Overview',
  wind: 'Wind Speed Overview',
  rain: 'Rain Rate Overview',
  snow: 'Snowfall Rate Overview',
}

const TILE = 'flex min-w-0 flex-col justify-between gap-1 rounded-lg border border-line/70 bg-surface-2 px-2.5 py-2'

function WeatherOverview({ mode, summary, timeLabel, coverageText, frameStatus }) {
  const id = useId()
  if (!summary) return null
  const risk = mode.kind === 'levels'
  const sentence = risk
    ? describeRiskHour(summary, (level) => getRiskLevel(level).label)
    : summary.missing > 0
      ? `${summary.missing} of ${summary.total} weather locations have no forecast for this hour.`
      : null
  return (
    <section aria-labelledby={`${id}-title`} className="@container rounded-xl border border-line bg-surface p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-semibold text-ink">
          {OVERVIEW_TITLES[mode.id] ?? 'Weather Overview'}
        </h3>
        <InfoTip label={risk ? 'About these counts' : 'About this value'}>
          {risk
            ? 'Each count is a number of weather locations along and near your routes at the selected forecast hour, not miles or a percentage of the route. Unavailable means the forecast is missing there; it is never counted as Low.'
            : `${mode.description} The highest value among the weather locations shown, not the weather at any one place on your route.`}
        </InfoTip>
      </div>
      <p className="text-xs text-muted">{timeLabel}</p>
      {coverageText && <p className="text-xs text-muted">{coverageText}</p>}
      {risk ? (
        <dl className="mt-3 grid grid-cols-2 gap-2 @[23rem]:grid-cols-3">
          {[...RISK_LEVEL_ORDER, 'UNKNOWN'].map((level) => (
            <div key={level} className={TILE}>
              <dt className="flex min-w-0 items-start gap-1.5 text-xs leading-tight font-medium wrap-break-word text-slate-700">
                <span className={`mt-0.5 size-2.5 shrink-0 rounded-full ${getRiskLevel(level).dotClass}`} aria-hidden="true" />
                {getRiskLevel(level).label}
              </dt>
              <dd className="text-lg leading-none font-semibold text-ink tabular-nums">
                {level === 'UNKNOWN' ? summary.missing : summary.counts[level]}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className={TILE}>
            <dt className="text-xs leading-tight font-medium text-slate-700">Highest {mode.shortLabel.toLowerCase()}</dt>
            <dd className="text-lg leading-none font-semibold text-ink tabular-nums">
              {summary.max === null ? 'Not available' : `${summary.max.toFixed(mode.digits)} ${mode.unit}`}
            </dd>
          </div>
          <div className={TILE}>
            <dt className="text-xs leading-tight font-medium text-slate-700">Locations with a forecast</dt>
            <dd className="text-lg leading-none font-semibold text-ink tabular-nums">
              {summary.total - summary.missing} / {summary.total}
            </dd>
          </div>
        </dl>
      )}
      {(sentence || frameStatus === 'unavailable') && (
        <p className="mt-3 text-sm text-slate-700">
          {sentence ?? 'No forecast values are available for this hour.'}
        </p>
      )}
    </section>
  )
}

function errorText(error) {
  const wait = retryAfterSeconds(error)
  switch (error?.code) {
    case 'ROUTE_DATA_EXPIRED':
      return {
        title: 'Please recalculate your trip',
        message: 'The routes for this trip are no longer stored on the server. Find routes again to load the weather forecast; your trip details are kept.',
        retry: false,
        regenerate: true,
      }
    case 'RATE_LIMITED':
      return {
        title: 'Too many requests',
        message: wait ? `Please wait ${wait} seconds, then try again.` : 'Please wait a moment, then try again.',
        retry: true,
      }
    case 'TIMEOUT':
      return { title: 'The weather forecast took too long', message: 'The weather service may be busy. Please try again.', retry: true }
    case 'NETWORK_ERROR':
      return { title: 'The server could not be reached', message: 'Check your connection and try again.', retry: true }
    default:
      return { title: 'The weather forecast could not be loaded', message: error?.message ?? 'Please try again.', retry: true }
  }
}

const UNAFFECTED = 'Your routes, route risk and recommendation are not affected.'

function clockLabel(ms, timeZone) {
  const parts = Number.isFinite(ms) ? formatEtaParts(ms, timeZone) : null
  return parts ? `${parts.date}, ${parts.time} ${parts.zone}` : null
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

function ForecastDetails({ heatmap, forecast, timeZone, referenceMs, scopedCount, routeLabel }) {
  const id = useId()
  const corridor = heatmap.corridor
  const locations = corridor?.sampleCount ?? heatmap.points.length
  const routeCount = corridor?.routeIds.length || null
  const fetchedLabel = clockLabel(heatmap.fetchedAtMs, timeZone)
  const facts = [
    ['Weather locations', scopedCount !== null && scopedCount !== locations ? `${locations} (${scopedCount} for ${routeLabel ?? 'the selected route'})` : String(locations)],
    routeCount ? ['Routes covered', String(routeCount)] : null,
    ['Forecast range', plural(heatmap.maxHour, 'hour', 'hours')],
    ['Last retrieved', fetchedLabel ?? 'Not provided'],
  ].filter(Boolean)
  return (
    <section aria-labelledby={`${id}-title`} className="rounded-xl border border-line bg-surface p-3 sm:p-4 text-sm">
      <h3 id={`${id}-title`} className="font-semibold text-ink">
        Forecast Details
      </h3>
      <dl className="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1">
        {facts.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd className="min-w-0 font-medium wrap-break-word text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {forecast?.stale && (
        <p className="mt-2 text-amber-800" role="status">
          Newer forecasts may be available. Refresh to update the map.
        </p>
      )}
      {heatmap.status === 'partial' && (
        <p className="mt-2 text-slate-700">
          Some locations or hours have no forecast. They are shown as hollow “no forecast” dots, never as Low.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {forecast?.onRefresh && (
          <Button variant="outline" onClick={forecast.onRefresh} disabled={forecast.refreshing}>
            <RefreshCw className={`size-4 ${forecast.refreshing ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
            {forecast.refreshing ? 'Refreshing forecast…' : 'Refresh Forecast'}
          </Button>
        )}
        <WeatherAttribution />
      </div>
      {forecast?.refreshError && (
        <p className="mt-2 text-red-800" role="alert">
          The forecast could not be refreshed: {forecast.refreshError.message} The forecast shown is from the previous
          request.
        </p>
      )}
      <details className="group mt-3 border-t border-line pt-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md font-medium text-ink focus-visible:outline-2 focus-visible:outline-primary sm:min-h-9 [&::-webkit-details-marker]:hidden">
          How this forecast works
          <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700">
          {corridor?.halfWidthMiles && corridor?.spacingMiles ? (
            <li>
              Weather is checked at selected locations on each route and {corridor.halfWidthMiles} mi to each side, about
              every {Math.round(corridor.spacingMiles)} mi along the road. Nearby locations are shared between routes.
              {corridor.reducedResolution && corridor.requestedSpacingMiles
                ? ` These routes are long, so locations are farther apart than the usual ${corridor.requestedSpacingMiles} mi.`
                : ''}
            </li>
          ) : (
            <li>Weather is checked at selected locations along and near your routes.</li>
          )}
          <li>
            Each dot shows the forecast for its own location.
          </li>
          <li>
            Hour 0 is {forecastTimeLabel(referenceMs, 0, timeZone) ?? 'the hour the forecast was loaded'}. Rain and
            snowfall are hourly averages.
          </li>
          <li>
            “Last retrieved” is when the forecast was received from Open-Meteo, not when the weather model was last run.
          </li>
          <li>
            Combined risk applies the same wind, rain, snowfall and load rules as your route risk. This forecast does not
            change the risk at your arrival times or the recommendation; Update weather refreshes those.
          </li>
        </ul>
      </details>
    </section>
  )
}

export default function WeatherMapPanel({
  heatmap,
  forecast,
  indices = null,
  scope = 'route',
  onScopeChange,
  routeLabel,
  mode,
  onModeChange,
  visible,
  onVisibleChange,
  opacity,
  onOpacityChange,
  hour,
  onHourChange,
  playing,
  onPlayingChange,
  timeZone,
  fallbackReferenceMs,
}) {
  const id = useId()
  const state = forecast?.state ?? (heatmap ? 'ready' : 'none')
  const definition = weatherMode(mode)
  const available = state === 'ready' && Boolean(heatmap)
  const referenceMs = heatmap?.referenceMs ?? fallbackReferenceMs
  const values = available ? pickValues(heatmapValues(heatmap, definition.key, hour), indices) : null
  const summary = available ? summarizeHour(values, definition.kind) : null
  const providedModes = available ? WEATHER_LAYER_MODES.filter((item) => heatmap.layers[item.key]) : []
  const scoped = available && Boolean(heatmap.pointRoutes) && Boolean(onScopeChange)
  const shownCount = values?.length ?? 0
  const routeCount = available ? heatmap.corridor?.routeIds.length || null : null
  let coverageText = available ? plural(shownCount, 'weather location', 'weather locations') : null
  if (coverageText && scoped && scope !== 'all') coverageText += ` · ${routeLabel ?? 'Selected route'}`
  else if (coverageText && routeCount) coverageText += ` · ${plural(routeCount, 'route', 'routes')}`
  const failure = state === 'error' ? errorText(forecast?.error) : null

  return (
    <div className="flex flex-col gap-3">
      {state === 'none' && (
        <section className="flex gap-3 rounded-xl border border-line bg-surface p-3 sm:p-4 text-sm" aria-labelledby={`${id}-na`}>
          <CloudOff className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id={`${id}-na`} className="font-semibold text-ink">
              Weather forecast not available
            </h2>
            <p className="mt-1 text-slate-700">
              The 48-hour weather forecast needs this trip&apos;s routes on the server, which are not available for these
              results. Find routes again to load it. Weather at each checkpoint is in the route details.
            </p>
          </div>
        </section>
      )}
      {state === 'loading' && (
        <section className="rounded-xl border border-line bg-surface p-3 sm:p-4" aria-labelledby={`${id}-loading`}>
          <h2 id={`${id}-loading`} className="sr-only">
            Loading the weather forecast
          </h2>
          <Loader label="Retrieving the 48-hour weather forecast along your routes…" />
        </section>
      )}
      {state === 'error' && (
        <ErrorState
          title={failure.title}
          message={`${failure.message} ${UNAFFECTED}`}
          requestId={forecast?.error?.requestId}
          onRetry={failure.retry ? forecast?.onRetry : failure.regenerate ? forecast?.onRegenerate : undefined}
          retryLabel={failure.retry ? undefined : 'Find routes again'}
        />
      )}
      {state === 'unavailable' && (
        <section className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm" aria-labelledby={`${id}-unavailable`}>
          <CloudOff className="mt-0.5 size-5 shrink-0 text-amber-800" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id={`${id}-unavailable`} className="font-semibold text-ink">
              The weather forecast could not be retrieved
            </h2>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-700">
              {(forecast?.warnings?.length ? forecast.warnings : [{ code: 'NONE', message: 'No forecast values were returned.' }]).map(
                (warning) => (
                  <li key={warning.code}>{warning.message}</li>
                ),
              )}
            </ul>
            <p className="mt-1 text-slate-700">{UNAFFECTED}</p>
            {forecast?.onRetry && (
              <Button variant="outline" className="mt-3" onClick={forecast.onRetry}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Try again
              </Button>
            )}
          </div>
        </section>
      )}

      <div className={`rounded-xl border border-line bg-surface p-3 sm:p-4 ${available ? '' : 'opacity-70'}`}>
        <ModeSelector value={mode} onChange={onModeChange} disabled={!available} />
        {available && providedModes.length < WEATHER_LAYER_MODES.length && (
          <p className="mt-2 text-xs text-muted">Some layers are not available for this trip.</p>
        )}
        {scoped && <ScopeSelector value={scope} onChange={onScopeChange} routeLabel={routeLabel} />}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onVisibleChange(!visible)}
            disabled={!available}
            aria-pressed={visible}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
          >
            {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            {visible ? 'Hide weather layer' : 'Show weather layer'}
          </button>
          <div>
            <label htmlFor={`${id}-opacity`} className="flex items-center justify-between text-xs font-medium text-ink">
              Layer opacity
              <span className="text-muted tabular-nums">{Math.round(opacity * 100)}%</span>
            </label>
            <input
              id={`${id}-opacity`}
              type="range"
              min={20}
              max={90}
              step={5}
              value={Math.round(opacity * 100)}
              disabled={!available || !visible}
              onChange={(event) => onOpacityChange(Number(event.target.value) / 100)}
              className="h-11 w-full cursor-pointer accent-primary disabled:cursor-not-allowed sm:h-8"
            />
          </div>
        </div>
      </div>

      <ForecastTimeline
        hour={hour}
        onHourChange={onHourChange}
        playing={playing}
        onPlayingChange={onPlayingChange}
        referenceMs={referenceMs}
        timeZone={timeZone}
        disabled={!available}
        maxHour={available ? Math.min(48, heatmap.maxHour) : 48}
        frameStatus={available ? heatmap.frameStatus?.[hour] : null}
      />

      {available && (
        <WeatherOverview
          mode={definition}
          summary={summary}
          timeLabel={forecastTimeLabel(referenceMs, hour, timeZone)}
          coverageText={coverageText}
          frameStatus={heatmap.frameStatus?.[hour]}
        />
      )}

      {available && !heatmap.demo && (
        <ForecastDetails
          heatmap={heatmap}
          forecast={forecast}
          timeZone={timeZone}
          referenceMs={referenceMs}
          scopedCount={scoped && indices ? indices.length : null}
          routeLabel={routeLabel}
        />
      )}

      {(!available || heatmap.demo) && <WeatherAttribution className="text-xs text-muted" />}
    </div>
  )
}
