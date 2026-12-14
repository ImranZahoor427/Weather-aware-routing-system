import { CalendarClock, Clock, Info, MapPinned, Route as RouteIcon, TriangleAlert } from 'lucide-react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { formatEtaParts } from '../../utils/dateTime'
import { formatMiles } from '../../utils/formatDistance'
import { formatDuration } from '../../utils/formatDuration'
import TripStatusNotice from './TripStatusNotice'
import ErrorState from '../common/ErrorState'
import Loader from '../common/Loader'
import Select from '../common/Select'
import StatTile from '../common/StatTile'
import SamplingInterval from '../trip/SamplingInterval'
import CheckpointTable from './CheckpointTable'
import CheckpointTimeline from './CheckpointTimeline'
import WeatherAttribution from '../weather/WeatherAttribution'
import WeatherSummary from '../weather/WeatherSummary'
import WeatherWarning from '../weather/WeatherWarning'
import { formatAverageRisk, formatRiskMiles, ineligibilityText, routeRiskSummary } from '../../utils/riskData'
import NoTravelRouteNotice from '../risk/NoTravelRouteNotice'
import RiskBadge from '../risk/RiskBadge'
import RiskDistributionBar from '../risk/RiskDistributionBar'
import { NoTravelWarning } from '../risk/RecommendationStatus'

function RiskSummary({ route, recommended }) {
  const summary = routeRiskSummary(route)
  return (
    <section aria-labelledby="risk-summary-heading" className="rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="risk-summary-heading" className="text-base font-semibold text-ink">
          Weather risk
        </h2>
        {summary ? (
          <span className="flex items-center gap-1.5 text-xs text-muted">
            Highest <RiskBadge level={summary.maxRisk} size="xs" />
          </span>
        ) : (
          <RiskBadge notEvaluated size="xs" />
        )}
      </div>
      {summary ? (
        <>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[
              ['Average Risk (0–4)', formatAverageRisk(summary.averageRisk)],
              ['Severe miles', formatRiskMiles(summary.riskMiles.SEVERE)],
              ['High miles', formatRiskMiles(summary.riskMiles.HIGH)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-surface-2 px-2 py-1.5">
                <dt className="text-[0.6875rem] text-muted">{label}</dt>
                <dd className="font-semibold text-ink tabular-nums">{value ?? '—'}</dd>
              </div>
            ))}
          </dl>
          <RiskDistributionBar summary={summary} showLegend className="mt-3" />
          <p className={`mt-2 text-sm ${summary.eligible ? 'text-slate-700' : 'font-medium text-red-800'}`}>
            {recommended
              ? 'This is the recommended route.'
              : summary.eligible
                ? 'Eligible for recommendation.'
                : `Not recommended: ${summary.ineligibilityReasons.map(ineligibilityText).join(', ').toLowerCase()}.`}
          </p>
          <NoTravelRouteNotice route={route} className="mt-3" />
        </>
      ) : (
        <p className="mt-1 text-sm text-slate-700">
          Risk levels are not available for this route.
        </p>
      )}
    </section>
  )
}

export const TABLE_MEDIA_QUERY = '(min-width: 640px)'

export default function RouteDetails({
  route,
  routes,
  onSelectRoute,
  timeZone,
  interval,
  onIntervalChange,
  recalc,
  onRetryRecalc,
  onRegenerate,
  selectedCheckpointId,
  onSelectCheckpoint,
  showAllCheckpoints,
  onShowAllCheckpointsChange,
  forecastHorizonEnd,
  onRetryWeather,
  onChangeDeparture,
  recommendedRouteId = null,
}) {
  const wide = useMediaQuery(TABLE_MEDIA_QUERY)
  const arrival = formatEtaParts(route.estimated_arrival_time ?? route.arrival_time, timeZone)
  const analyzed = route.checkpoint_analysis_status === 'complete'
  const busy = recalc.status === 'loading'
  const List = wide ? CheckpointTable : CheckpointTimeline
  const retrying = recalc.kind === 'weather'

  return (
    <div className="flex flex-col gap-3">
      {routes.length > 1 && (
        <Select
          className="[&_select]:h-11"
          label="Route"
          value={route.id}
          onChange={(event) => onSelectRoute(event.target.value)}
          options={routes.map((item) => ({
            value: item.id,
            label: item.option?.label ? `${item.label} · ${item.option.label}` : item.label,
          }))}
        />
      )}

      <section aria-labelledby="route-summary-heading">
        <h2 id="route-summary-heading" className="sr-only">
          Route summary
        </h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 2xl:grid-cols-4">
          <StatTile icon={RouteIcon} label="Total Distance" value={formatMiles(route.distance_miles)} />
          <StatTile icon={Clock} label="Estimated Travel Time" value={formatDuration(route.duration_seconds)} />
          <StatTile
            icon={CalendarClock}
            label="Estimated Arrival"
            value={arrival ? `${arrival.time} ${arrival.zone}` : '—'}
            detail={arrival?.date}
          />
          <StatTile
            icon={MapPinned}
            label="Total Checkpoints"
            value={analyzed ? String(route.checkpoint_count) : 'Unavailable'}
            detail={analyzed ? `Every ${route.sampling_interval_miles} mi` : undefined}
          />
        </dl>
      </section>

      {analyzed && <WeatherSummary route={route} />}
      {analyzed && <RiskSummary route={route} recommended={route.id === recommendedRouteId} />}
      {analyzed && (
        <NoTravelWarning
          routes={[route]}
          timeZone={timeZone}
          onReviewRoute={(_, checkpointId) => onSelectCheckpoint(checkpointId)}
          onChooseRoute={onSelectRoute}
          alternativeRouteId={recommendedRouteId !== route.id ? recommendedRouteId : null}
          onChangeDeparture={onChangeDeparture}
        />
      )}
      {analyzed && (
        <WeatherWarning
          routes={[route]}
          horizonEnd={forecastHorizonEnd}
          timeZone={timeZone}
          onRetry={onRetryWeather}
          onChangeDeparture={onChangeDeparture}
          busy={busy}
        />
      )}

      <div className="rounded-xl border border-line bg-surface p-4">
        <SamplingInterval
          value={interval}
          onChange={onIntervalChange}
          label="Checkpoint interval"
          hint="Recalculated from the routes already found, without a new route search."
        />
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
          <input
            type="checkbox"
            checked={showAllCheckpoints}
            onChange={(event) => onShowAllCheckpointsChange(event.target.checked)}
            className="size-4.5 shrink-0 accent-primary"
          />
          Show checkpoints for all routes on the map
        </label>
      </div>

      <div aria-live="polite" className="empty:hidden">
        {busy && (
          <Loader
            label={retrying ? 'Retrieving weather forecasts along your routes…' : 'Recalculating checkpoints and weather…'}
          />
        )}
      </div>
      {recalc.status === 'error' && (
        <ErrorState
          title={retrying ? 'Weather forecasts could not be retrieved' : 'Checkpoints could not be recalculated'}
          message={`${recalc.error?.message ?? 'Please try again.'} ${
            retrying
              ? 'The weather shown is from the previous request.'
              : 'The checkpoints and weather shown are still for the previous interval.'
          }`}
          requestId={recalc.error?.requestId}
          onRetry={onRetryRecalc}
        />
      )}
      {recalc.status === 'expired' && <TripStatusNotice expired onRegenerate={onRegenerate} />}

      <section aria-labelledby="checkpoints-heading" className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="checkpoints-heading" className="text-base font-semibold text-ink">
            Checkpoints
          </h2>
          {analyzed && (
            <p className="text-xs text-muted">
              {route.checkpoint_count} checkpoints · every {route.sampling_interval_miles} mi
            </p>
          )}
        </div>
        {analyzed ? (
          <List
            checkpoints={route.checkpoints}
            selectedId={selectedCheckpointId}
            onSelect={onSelectCheckpoint}
            timeZone={timeZone}
            routeLabel={route.label}
            busy={busy}
          />
        ) : (
          <div className="flex gap-3 rounded-xl border border-red-200 bg-red-50 p-4" role="status">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-red-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Checkpoints could not be calculated for this route</p>
              <p className="mt-1 text-sm wrap-break-word text-slate-700">
                {route.checkpoint_analysis_error?.message ?? 'The route data could not be analyzed.'} The route itself
                is still shown on the map.
              </p>
            </div>
          </div>
        )}
        <div className="flex gap-2 text-xs text-muted">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <div>
            <p>
              Times are shown in {timeZone.replaceAll('_', ' ')} time. Rain and snowfall are hourly averages.{' '}
              {routeRiskSummary(route)
                ? 'Each stretch between two checkpoints takes the higher risk of its two ends.'
                : 'Weather risk is not evaluated yet.'}
            </p>
            <WeatherAttribution className="mt-1" />
          </div>
        </div>
      </section>
    </div>
  )
}
